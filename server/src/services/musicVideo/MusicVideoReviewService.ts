import type { MusicGenreBucket } from '@tunarr/types/schemas';
import { eq } from 'drizzle-orm';
import { inject, injectable } from 'inversify';
import type { DrizzleDBAccess } from '../../db/schema/index.ts';
import {
  MusicVideoMetadata,
  type GenreVote,
  type MusicVideoMetadataRow,
} from '../../db/schema/MusicVideoMetadata.ts';
import { KEYS } from '../../types/inject.ts';
import { LoggerFactory } from '../../util/logging/LoggerFactory.ts';
import { effectiveMetadata, type YearBasis } from './effective.ts';
import { MusicChannelRuleService } from './MusicChannelRuleService.ts';
import {
  loadMetadata,
  loadMusicVideoFiles,
  type MusicVideoFile,
  type PathFilter,
} from './musicVideoLibrary.ts';
import { looksLikeChristmas, parseArtistTitle } from './titleParsing.ts';

/** The request can't be done; the message says why and is safe to show. */
export class ReviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReviewError';
  }
}

/**
 *  - unverified: a year is in use (iTunes's) but MusicBrainz didn't confirm it
 *                and nobody has set one by hand. What to go through and correct.
 *  - noyear:     no year was found at all (nothing matched, or an unparseable name).
 *  - attention:  either of the above, or anything the lookup couldn't match.
 *  - overridden: corrected by hand.
 */
export type ReviewFilter =
  | 'unverified'
  | 'noyear'
  | 'attention'
  | 'overridden'
  | 'all';

export interface ReviewQuery extends PathFilter {
  /** Matches anywhere in the file name, ignoring case. */
  search?: string;
  filter?: ReviewFilter;
  limit?: number;
  offset?: number;
}

export interface ReviewItem {
  fileKey: string;
  /** The file's name, as it is on disk. */
  fileName: string;
  artist: string | null;
  title: string | null;
  /** Whether a lookup has run for it yet. */
  lookedUp: boolean;
  status: MusicVideoMetadataRow['status'] | null;
  /** What each source said, for judging a dispute. */
  yearItunes: number | null;
  yearMusicbrainz: number | null;
  /** The year actually in use, and why (or why not). */
  year: number | null;
  yearBasis: YearBasis | null;
  /** What the file's own tags say: the year, the genre labels, whether it is live. */
  yearTag: number | null;
  tagGenres: string[] | null;
  live: boolean | null;
  genres: GenreVote[];
  /** The genre channels it's on. */
  buckets: MusicGenreBucket[];
  christmas: boolean;
  overrideYear: number | null;
  overrideGenres: MusicGenreBucket[] | null;
  overrideChristmas: boolean | null;
  /** Looked up but not usable as-is, and not yet corrected. */
  needsAttention: boolean;
}

/** What to change. Undefined leaves a field alone; null clears a correction. */
export interface OverridePatch {
  overrideYear?: number | null;
  overrideGenres?: MusicGenreBucket[] | null;
  overrideChristmas?: boolean | null;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

function basename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function toItem(
  file: MusicVideoFile,
  row: MusicVideoMetadataRow | undefined,
): ReviewItem {
  const fileName = basename(file.path);
  if (!row) {
    return {
      fileKey: file.fileKey,
      fileName,
      artist: null,
      title: null,
      lookedUp: false,
      status: null,
      yearItunes: null,
      yearMusicbrainz: null,
      year: null,
      yearBasis: null,
      yearTag: null,
      tagGenres: null,
      live: null,
      genres: [],
      buckets: [],
      christmas: looksLikeChristmas(file.path),
      overrideYear: null,
      overrideGenres: null,
      overrideChristmas: null,
      needsAttention: false,
    };
  }

  const effective = effectiveMetadata(row);
  const corrected =
    row.overrideYear !== null ||
    row.overrideGenres !== null ||
    row.overrideChristmas !== null;

  return {
    fileKey: file.fileKey,
    fileName,
    artist: row.artist,
    title: row.title,
    lookedUp: true,
    status: row.status,
    yearItunes: row.year,
    yearMusicbrainz: row.yearMusicbrainz,
    year: effective.year,
    yearBasis: effective.yearBasis,
    yearTag: row.tagYear,
    tagGenres: row.tagGenres,
    live: row.tagLive,
    genres: row.genres ?? [],
    buckets: effective.buckets,
    christmas: effective.christmas,
    overrideYear: row.overrideYear,
    overrideGenres: row.overrideGenres,
    overrideChristmas: row.overrideChristmas,
    needsAttention:
      !corrected &&
      (row.status !== 'matched' ||
        effective.yearBasis === 'disputed' ||
        effective.yearBasis === 'unconfirmed' ||
        effective.yearBasis === 'none'),
  };
}

/**
 * Browsing music videos and correcting what was looked up. A correction wins
 * over any lookup, survives every future one, and rebuilds the rule-based
 * channels so it takes effect straight away.
 */
@injectable()
export class MusicVideoReviewService {
  readonly #logger = LoggerFactory.child({
    className: MusicVideoReviewService.name,
  });
  #pending?: Promise<void>;

  constructor(
    @inject(KEYS.DrizzleDB) private db: DrizzleDBAccess,
    @inject(MusicChannelRuleService) private rules: MusicChannelRuleService,
  ) {}

  /** Resolves once any channel rebuild started by a correction is done. */
  whenIdle(): Promise<void> {
    return this.#pending ?? Promise.resolve();
  }

  list(query: ReviewQuery = {}): { total: number; items: ReviewItem[] } {
    const files = loadMusicVideoFiles(this.db, query);
    const metadata = loadMetadata(this.db);
    const search = query.search?.trim().toLowerCase();
    const filter = query.filter ?? 'attention';

    const matching: ReviewItem[] = [];
    for (const file of files.values()) {
      if (search && !file.fileKey.includes(search)) {
        continue;
      }
      const item = toItem(file, metadata.get(file.fileKey));
      const keep =
        filter === 'all' ||
        (filter === 'attention' && item.needsAttention) ||
        (filter === 'unverified' &&
          item.overrideYear === null &&
          (item.yearBasis === 'disputed' ||
            item.yearBasis === 'unconfirmed' ||
            item.yearBasis === 'pending')) ||
        (filter === 'noyear' &&
          item.lookedUp &&
          item.overrideYear === null &&
          item.yearBasis === 'none') ||
        (filter === 'overridden' &&
          (item.overrideYear !== null ||
            item.overrideGenres !== null ||
            item.overrideChristmas !== null));
      if (keep) {
        matching.push(item);
      }
    }

    matching.sort((a, b) => a.fileKey.localeCompare(b.fileKey));
    const limit = Math.min(Math.max(query.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    const offset = Math.max(query.offset ?? 0, 0);
    return {
      total: matching.length,
      items: matching.slice(offset, offset + limit),
    };
  }

  /** Applies a correction and rebuilds the channels in the background. */
  setOverride(fileKey: string, patch: OverridePatch): ReviewItem {
    if (
      patch.overrideYear === undefined &&
      patch.overrideGenres === undefined &&
      patch.overrideChristmas === undefined
    ) {
      throw new ReviewError('There is nothing to change.');
    }

    const file = loadMusicVideoFiles(this.db).get(fileKey);
    if (!file) {
      throw new ReviewError('That music video was not found in the library.');
    }

    if (!loadMetadata(this.db).has(fileKey)) {
      // A video nobody has looked up yet can still be corrected: give it a
      // row to hold the correction. Marked manual, and "found nothing" is
      // the honest status for a lookup that never ran.
      const parsed = parseArtistTitle(file.path);
      this.db
        .insert(MusicVideoMetadata)
        .values({
          fileKey,
          artist: parsed?.artist ?? null,
          title: parsed?.title ?? null,
          year: null,
          genres: [],
          matchCount: 0,
          christmas: looksLikeChristmas(file.path),
          status: 'unmatched',
          source: 'manual',
          lookedUpAt: Date.now(),
        })
        .run();
    }

    this.db
      .update(MusicVideoMetadata)
      .set({
        overrideYear: patch.overrideYear,
        overrideGenres: patch.overrideGenres,
        overrideChristmas: patch.overrideChristmas,
      })
      .where(eq(MusicVideoMetadata.fileKey, fileKey))
      .run();

    this.#pending = this.rules
      .rebuildAll()
      .then(() => undefined)
      .catch((err) =>
        this.#logger.error(err, 'Failed to rebuild music channels after a correction'),
      );

    return toItem(file, loadMetadata(this.db).get(fileKey));
  }
}
