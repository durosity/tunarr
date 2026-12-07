import { MUSIC_GENRE_BUCKETS, type MusicGenreBucket } from '@tunarr/types/schemas';
import { inject, injectable } from 'inversify';
import type { DrizzleDBAccess } from '../../db/schema/index.ts';
import { KEYS } from '../../types/inject.ts';
import { LoggerFactory } from '../../util/logging/LoggerFactory.ts';
import { assessCatalogueResults } from './catalogue.ts';
import { bucketsForVotes, decadeOf } from './genreBuckets.ts';
import {
  CatalogueUnavailableError,
  ItunesClient,
  type CatalogueClient,
} from './itunesClient.ts';
import { MusicChannelRuleService } from './MusicChannelRuleService.ts';
import {
  loadMetadata,
  loadMusicVideoFiles,
  upsertMetadata,
  type PathFilter,
} from './musicVideoLibrary.ts';
import {
  looksLikeChristmas,
  musicVideoFileKey,
  parseArtistTitle,
} from './titleParsing.ts';

export interface EnrichmentOptions extends PathFilter {
  /** Look again at videos that found no match before. */
  retryUnmatched?: boolean;
}

export interface EnrichmentProgress {
  running: boolean;
  /** Videos this run set out to look up. */
  total: number;
  processed: number;
  matched: number;
  unmatched: number;
  unparseable: number;
  startedAt?: number;
  finishedAt?: number;
  /** Set when the run stopped early because the catalogue was unreachable. */
  error?: string;
  /** Set when the run was stopped on request. */
  stopped?: boolean;
}

export interface EnrichmentReport {
  /** Music videos in scope (one per file). */
  files: number;
  matched: number;
  unmatched: number;
  /** Names with no " - " to tell artist from title. */
  unparseable: number;
  /** Not looked up yet. */
  pending: number;
  /** Matched videos by decade, e.g. { 1980: 120 }. */
  decades: Record<string, number>;
  /** Matched videos per genre channel. A song can be in several. */
  genres: Record<MusicGenreBucket, number>;
  christmas: number;
  /** Some videos that found nothing, to judge whether it's worth fixing. */
  unmatchedSample: string[];
  progress: EnrichmentProgress;
}

const IDLE: EnrichmentProgress = {
  running: false,
  total: 0,
  processed: 0,
  matched: 0,
  unmatched: 0,
  unparseable: 0,
};

/**
 * Looks up the year and genres of music videos, in the background, one video
 * at a time. Results are kept per file, so a run can be stopped, resumed
 * after a restart, or repeated for new videos, and only does the work that's
 * outstanding.
 */
@injectable()
export class MusicVideoEnrichmentService {
  readonly #logger = LoggerFactory.child({
    className: MusicVideoEnrichmentService.name,
  });

  /** Replaceable so tests need no network. */
  client: CatalogueClient = new ItunesClient();

  #progress: EnrichmentProgress = { ...IDLE };
  #abort?: AbortController;
  #current?: Promise<void>;

  constructor(
    @inject(KEYS.DrizzleDB) private db: DrizzleDBAccess,
    @inject(MusicChannelRuleService) private rules: MusicChannelRuleService,
  ) {}

  get progress(): EnrichmentProgress {
    return { ...this.#progress };
  }

  /**
   * Starts a run in the background and returns at once. If one is already
   * going, that one carries on and nothing new is started.
   */
  start(options: EnrichmentOptions = {}): { started: boolean; total: number } {
    if (this.#progress.running) {
      return { started: false, total: this.#progress.total };
    }

    const files = loadMusicVideoFiles(this.db, options);
    const known = loadMetadata(this.db);
    const todo = [...files.values()].filter((f) => {
      const existing = known.get(f.fileKey);
      return (
        !existing || (options.retryUnmatched && existing.status === 'unmatched')
      );
    });

    this.#abort = new AbortController();
    this.#progress = {
      ...IDLE,
      running: true,
      total: todo.length,
      startedAt: Date.now(),
    };

    const run = this.#run(
      todo.map((f) => f.path),
      this.#abort.signal,
    ).finally(() => {
      if (this.#current === run) {
        this.#current = undefined;
      }
    });
    this.#current = run;
    return { started: true, total: todo.length };
  }

  /** Resolves once any run, including the channel rebuild after it, is done. */
  whenIdle(): Promise<void> {
    return this.#current ?? Promise.resolve();
  }

  /** Asks a running job to stop after the video it's on. */
  stop(): boolean {
    if (!this.#progress.running) {
      return false;
    }
    this.#abort?.abort();
    return true;
  }

  async #run(paths: string[], signal: AbortSignal) {
    let wroteAny = false;
    try {
      for (const path of paths) {
        if (signal.aborted) {
          this.#progress.stopped = true;
          break;
        }
        await this.#lookUp(path);
        wroteAny = true;
        this.#progress.processed++;
      }
    } catch (err) {
      // Anything unexpected ends the run but keeps what was done; the next
      // run picks up from the first video that has no result.
      this.#progress.error =
        err instanceof CatalogueUnavailableError
          ? err.message
          : `Unexpected error: ${err instanceof Error ? err.message : String(err)}`;
      this.#logger.error(err, 'Music video metadata run stopped early');
    } finally {
      this.#progress.running = false;
      this.#progress.finishedAt = Date.now();
    }

    if (wroteAny) {
      try {
        await this.rules.rebuildAll();
      } catch (err) {
        this.#logger.error(err, 'Failed to rebuild music channels after lookup');
      }
    }
  }

  async #lookUp(path: string) {
    const fileKey = musicVideoFileKey(path);
    const christmasByName = looksLikeChristmas(path);
    const parsed = parseArtistTitle(path);

    if (!parsed) {
      upsertMetadata(this.db, {
        fileKey,
        artist: null,
        title: null,
        year: null,
        genres: [],
        matchCount: 0,
        christmas: christmasByName,
        status: 'unparseable',
        source: 'itunes',
        lookedUpAt: Date.now(),
      });
      this.#progress.unparseable++;
      return;
    }

    const results = await this.client.searchSongs(parsed.artist, parsed.title);
    const verdict = assessCatalogueResults(results, parsed.artist, parsed.title);

    upsertMetadata(this.db, {
      fileKey,
      artist: parsed.artist,
      title: parsed.title,
      year: verdict.year,
      genres: verdict.genres,
      matchCount: verdict.matchCount,
      christmas: verdict.christmas || christmasByName,
      status: verdict.status,
      source: 'itunes',
      lookedUpAt: Date.now(),
    });
    if (verdict.status === 'matched') {
      this.#progress.matched++;
    } else {
      this.#progress.unmatched++;
    }
  }

  /** Where things stand for the videos matching `filter`. */
  report(filter: PathFilter = {}): EnrichmentReport {
    const files = loadMusicVideoFiles(this.db, filter);
    const metadata = loadMetadata(this.db);

    const report: EnrichmentReport = {
      files: files.size,
      matched: 0,
      unmatched: 0,
      unparseable: 0,
      pending: 0,
      decades: {},
      genres: Object.fromEntries(
        MUSIC_GENRE_BUCKETS.map((b) => [b, 0]),
      ) as Record<MusicGenreBucket, number>,
      christmas: 0,
      unmatchedSample: [],
      progress: this.progress,
    };

    for (const file of files.values()) {
      const meta = metadata.get(file.fileKey);
      if (!meta) {
        report.pending++;
        continue;
      }
      if (meta.christmas) {
        report.christmas++;
      }
      switch (meta.status) {
        case 'matched': {
          report.matched++;
          if (meta.year !== null) {
            const decade = String(decadeOf(meta.year));
            report.decades[decade] = (report.decades[decade] ?? 0) + 1;
          }
          for (const bucket of bucketsForVotes(meta.genres ?? [])) {
            report.genres[bucket]++;
          }
          break;
        }
        case 'unmatched':
          report.unmatched++;
          if (report.unmatchedSample.length < 25) {
            report.unmatchedSample.push(file.fileKey);
          }
          break;
        case 'unparseable':
          report.unparseable++;
          if (report.unmatchedSample.length < 25) {
            report.unmatchedSample.push(file.fileKey);
          }
          break;
      }
    }
    return report;
  }
}
