/**
 * What we actually believe about a music video, once corrections made by
 * hand and the two-source check on its year have been applied.
 */
import type { MusicGenreBucket } from '@tunarr/types/schemas';
import type { MusicVideoMetadataRow } from '../../db/schema/MusicVideoMetadata.ts';
import { bucketsForLabels, bucketsForVotes } from './genreBuckets.ts';

export type MusicMetadataFields = Pick<
  MusicVideoMetadataRow,
  | 'status'
  | 'year'
  | 'yearMusicbrainz'
  | 'musicbrainzCheckedAt'
  | 'genres'
  | 'christmas'
  | 'overrideYear'
  | 'overrideGenres'
  | 'overrideChristmas'
  | 'tagYear'
  | 'tagGenres'
>;

/**
 * Where the year in use came from, and how far it is confirmed. The year used
 * is the file's own (its tag, or failing that its name) when it has one, else
 * iTunes's unless it was set by hand, but only some are CONFIRMED:
 *  - override:    set by hand.
 *  - tagged:      confirmed: the file itself says so (its date tag, or the year
 *                 in its name). Whoever tagged it chose it, so no lookup is
 *                 made to check it.
 *  - agreed:      confirmed: MusicBrainz independently gave the same year
 *                 (within a year).
 *  - disputed:    UNCONFIRMED: MusicBrainz gave a different year. iTunes's
 *                 is used, but one of them is wrong and it may be iTunes's.
 *  - unconfirmed: UNCONFIRMED: MusicBrainz had nothing to check it against.
 *  - pending:     UNCONFIRMED: MusicBrainz hasn't been asked yet.
 *  - none:        no year was found at all, so none is used.
 *
 * Unconfirmed years are used so decade channels aren't left nearly empty, and
 * are listed for review. Measured on songs with known years iTunes alone is
 * right about 80% of the time, so a share of them will be wrong.
 */
export type YearBasis =
  | 'override'
  | 'tagged'
  | 'agreed'
  | 'disputed'
  | 'unconfirmed'
  | 'pending'
  | 'none';

export interface EffectiveMetadata {
  /**
   * The year to place the video in a decade by: set by hand, else iTunes's
   * (see yearBasis for whether it was confirmed), else null if none was found.
   */
  year: number | null;
  yearBasis: YearBasis;
  buckets: MusicGenreBucket[];
  /** Whether the genres were set by hand. */
  bucketsFromOverride: boolean;
  christmas: boolean;
}

/**
 * Two years from independent sources count as agreeing if they're within a
 * year of each other: catalogues date one song's first release a little
 * differently (an album in December, the single in January). Measured on
 * songs with known years, agreement was right every time, while taking
 * either source alone was wrong 1 time in 5.
 */
export const YEARS_AGREE_WITHIN = 1;

/** Whether a year in use has been confirmed, by hand or by a second source. */
export function isYearConfirmed(basis: YearBasis): boolean {
  return basis === 'override' || basis === 'tagged' || basis === 'agreed';
}

/**
 * The year when both sources agree. The earlier of the two is used, since
 * what's wanted is the original release.
 */
export function agreedYear(
  itunes: number | null,
  musicbrainz: number | null,
): number | null {
  if (itunes === null || musicbrainz === null) {
    return null;
  }
  return Math.abs(itunes - musicbrainz) <= YEARS_AGREE_WITHIN
    ? Math.min(itunes, musicbrainz)
    : null;
}

/**
 * The earliest year a music video could have. iTunes gives 1900 for a song it
 * has no date for (seen on real data), and a placeholder is worse than no
 * year: it would put the video on a decade channel it doesn't belong to.
 */
export const EARLIEST_PLAUSIBLE_YEAR = 1920;

/** A year from a lookup, or null if it is a placeholder rather than a date. */
const plausible = (year: number | null): number | null =>
  year !== null && year >= EARLIEST_PLAUSIBLE_YEAR ? year : null;

export function yearBasisOf(row: MusicMetadataFields): YearBasis {
  if (row.overrideYear !== null) return 'override';
  if (plausible(row.tagYear ?? null) !== null) return 'tagged';
  if (plausible(row.year) === null) return 'none';
  if (row.musicbrainzCheckedAt === null) return 'pending';
  if (row.yearMusicbrainz === null) return 'unconfirmed';
  return agreedYear(row.year, row.yearMusicbrainz) === null ? 'disputed' : 'agreed';
}

export function effectiveMetadata(row: MusicMetadataFields): EffectiveMetadata {
  const yearBasis = yearBasisOf(row);
  // A confirmed year wins; otherwise iTunes's is used as it stands (and is
  // flagged by yearBasis for review). Only 'none' has no year to use.
  const year =
    yearBasis === 'override'
      ? row.overrideYear
      : yearBasis === 'tagged'
        ? plausible(row.tagYear ?? null)
        : yearBasis === 'agreed'
          ? agreedYear(row.year, row.yearMusicbrainz)
          : plausible(row.year);

  const bucketsFromOverride = row.overrideGenres !== null;
  // By hand first, then what the file's own tags say, then the catalogue's
  // votes. A tagged video is placed whether or not the catalogue ever knew
  // the song, since the tags are all it needs.
  const buckets = bucketsFromOverride
    ? [...(row.overrideGenres ?? [])]
    : (row.tagGenres?.length ?? 0) > 0
      ? bucketsForLabels(row.tagGenres ?? [])
      : row.status === 'matched'
        ? bucketsForVotes(row.genres ?? [])
        : [];

  return {
    year,
    yearBasis,
    buckets,
    bucketsFromOverride,
    christmas: row.overrideChristmas ?? row.christmas,
  };
}
