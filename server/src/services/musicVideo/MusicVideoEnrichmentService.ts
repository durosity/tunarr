import { MUSIC_GENRE_BUCKETS, type MusicGenreBucket } from '@tunarr/types/schemas';
import { inject, injectable } from 'inversify';
import type { DrizzleDBAccess } from '../../db/schema/index.ts';
import type { MusicVideoMetadataRow } from '../../db/schema/MusicVideoMetadata.ts';
import { KEYS } from '../../types/inject.ts';
import { LoggerFactory } from '../../util/logging/LoggerFactory.ts';
import {
  assessCatalogueResults,
  estimateYear,
  matchCatalogueResults,
} from './catalogue.ts';
import { effectiveMetadata, type YearBasis } from './effective.ts';
import { decadeOf } from './genreBuckets.ts';
import {
  CatalogueUnavailableError,
  ItunesClient,
  type CatalogueClient,
} from './itunesClient.ts';
import { MusicBrainzClient, type RecordingClient } from './musicBrainzClient.ts';
import { MusicChannelRuleService } from './MusicChannelRuleService.ts';
import {
  loadMetadata,
  loadMusicVideoFiles,
  setMusicbrainzYear,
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
  /** How many years were checked against the second source this run. */
  crossChecked: number;
  /**
   * Checks skipped because the second source was unavailable. They stay
   * outstanding and are picked up by the next run.
   */
  deferred: number;
  /** Set while waiting for the second source to recover: when it will try again. */
  pausedUntil?: number;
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
  /** How far each video's year is trusted; see YearBasis. */
  years: Record<YearBasis, number>;
  /** Videos with something corrected by hand. */
  overridden: number;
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
  crossChecked: 0,
  deferred: 0,
};

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done);
  });
}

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
  /** The second opinion on each year. Replaceable for the same reason. */
  recordings: RecordingClient = new MusicBrainzClient();

  /**
   * How patient to be with the second source. Its search service sheds load
   * for hours at a time ("the server is busy" to everyone, not a limit on
   * us), so one failure must not end a long run: the check is left for later,
   * and after a few in a row we wait before trying again.
   */
  failuresBeforeCoolOff = 5;
  coolOffMs = 10 * 60_000;
  /** About an hour of continuous failure, then give up and say so. */
  maxCoolOffs = 6;
  /** Replaceable so tests needn't wait. Resolves early if aborted. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void> = abortableSleep;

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
   * The videos that still need work: never looked up, matched ones still
   * waiting for the second source to check their year, and (on request) ones
   * that found nothing last time.
   */
  #outstanding(options: EnrichmentOptions) {
    const files = loadMusicVideoFiles(this.db, options);
    const known = loadMetadata(this.db);
    const todo = [...files.values()].filter((f) => {
      const existing = known.get(f.fileKey);
      if (!existing) return true;
      // The file's own tags are the source of truth. A video with both a year
      // and genres in its tags has nothing to look up; one missing either is
      // looked up once, to fill the gap.
      if (existing.tagYear !== null && (existing.tagGenres?.length ?? 0) > 0) {
        return false;
      }
      if (existing.source === 'tags') {
        return existing.lookedUpAt === 0;
      }
      if (existing.status === 'matched') {
        return existing.musicbrainzCheckedAt === null;
      }
      return !!options.retryUnmatched && existing.status === 'unmatched';
    });
    return { todo, known };
  }

  /**
   * How many videos a run would look at, without starting one or touching the
   * progress of the last. For deciding whether a routine check has any work.
   */
  outstandingCount(options: EnrichmentOptions = {}): number {
    return this.#outstanding(options).todo.length;
  }

  /**
   * Starts a run in the background and returns at once. If one is already
   * going, that one carries on and nothing new is started.
   */
  start(options: EnrichmentOptions = {}): { started: boolean; total: number } {
    if (this.#progress.running) {
      return { started: false, total: this.#progress.total };
    }

    const { todo, known } = this.#outstanding(options);

    this.#abort = new AbortController();
    this.#progress = {
      ...IDLE,
      running: true,
      total: todo.length,
      startedAt: Date.now(),
    };

    const run = this.#run(
      todo.map((f) => f.path),
      known,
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

  async #run(
    paths: string[],
    known: ReadonlyMap<string, MusicVideoMetadataRow>,
    signal: AbortSignal,
  ) {
    let wroteAny = false;
    let consecutiveDeferred = 0;
    let coolOffs = 0;
    try {
      for (const path of paths) {
        if (signal.aborted) {
          this.#progress.stopped = true;
          break;
        }
        const outcome = await this.#lookUp(path, known.get(musicVideoFileKey(path)));
        wroteAny = true;

        if (outcome === 'deferred') {
          this.#progress.deferred++;
          consecutiveDeferred++;
          if (consecutiveDeferred >= this.failuresBeforeCoolOff) {
            if (++coolOffs > this.maxCoolOffs) {
              this.#progress.error =
                'The second source (MusicBrainz) stayed unavailable for about an hour, so the year checks were left for another run. Start it again later to carry on.';
              break;
            }
            this.#progress.pausedUntil = Date.now() + this.coolOffMs;
            await this.sleep(this.coolOffMs, signal);
            this.#progress.pausedUntil = undefined;
            consecutiveDeferred = 0;
          }
        } else {
          consecutiveDeferred = 0;
          this.#progress.processed++;
        }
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

  async #lookUp(
    path: string,
    existing: MusicVideoMetadataRow | undefined,
  ): Promise<'done' | 'deferred'> {
    const fileKey = musicVideoFileKey(path);
    // The tags name the song properly; the file name only roughly.
    const parsed =
      existing?.source === 'tags' && existing.artist && existing.title
        ? { artist: existing.artist, title: existing.title }
        : parseArtistTitle(path);

    // Stage 1, iTunes: genres and a first year. Skipped for a video that
    // already has them and is only waiting for stage 2.
    const needsItunes = !existing || existing.status === 'unmatched';
    let matched = existing?.status === 'matched';

    if (needsItunes) {
      const christmasByName = looksLikeChristmas(path);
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
        return 'done';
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
      matched = verdict.status === 'matched';
      if (matched) {
        this.#progress.matched++;
      } else {
        this.#progress.unmatched++;
      }
    }

    // Stage 2, MusicBrainz: an independent year. iTunes alone is wrong
    // about one song in five, so a year is only trusted where this agrees.
    if (matched && parsed) {
      let results;
      try {
        results = await this.recordings.searchRecordings(
          parsed.artist,
          parsed.title,
        );
      } catch (err) {
        if (err instanceof CatalogueUnavailableError) {
          // Not "found nothing": the check is simply left outstanding.
          return 'deferred';
        }
        throw err;
      }
      const years = matchCatalogueResults(results, parsed.artist, parsed.title)
        .map((m) => Number.parseInt(m.releaseDate?.slice(0, 4) ?? '', 10))
        .filter((y) => Number.isFinite(y));
      setMusicbrainzYear(this.db, fileKey, estimateYear(years));
      this.#progress.crossChecked++;
    }
    return 'done';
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
      years: {
        override: 0,
        tagged: 0,
        agreed: 0,
        disputed: 0,
        unconfirmed: 0,
        pending: 0,
        none: 0,
      },
      overridden: 0,
      unmatchedSample: [],
      progress: this.progress,
    };

    for (const file of files.values()) {
      const meta = metadata.get(file.fileKey);
      if (!meta) {
        report.pending++;
        continue;
      }

      // Everything below counts what we'd actually USE: years only where the
      // two sources agree (or one was set by hand), genres as corrected.
      const effective = effectiveMetadata(meta);
      if (effective.christmas) {
        report.christmas++;
      }
      if (
        meta.overrideYear !== null ||
        meta.overrideGenres !== null ||
        meta.overrideChristmas !== null
      ) {
        report.overridden++;
      }
      report.years[effective.yearBasis]++;
      if (effective.year !== null) {
        const decade = String(decadeOf(effective.year));
        report.decades[decade] = (report.decades[decade] ?? 0) + 1;
      }
      for (const bucket of effective.buckets) {
        report.genres[bucket]++;
      }

      switch (meta.status) {
        case 'matched':
          report.matched++;
          break;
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
