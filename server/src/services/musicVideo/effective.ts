/**
 * What we actually believe about a music video, once corrections made by
 * hand and the two-source check on its year have been applied.
 */
import type { MusicGenreBucket } from '@tunarr/types/schemas';
import type { MusicVideoMetadataRow } from '../../db/schema/MusicVideoMetadata.ts';
import { bucketsForVotes } from './genreBuckets.ts';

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
>;

/**
 * Why the year is, or isn't, being used.
 *  - override:    set by hand.
 *  - agreed:      iTunes and MusicBrainz independently gave the same year
 *                 (within a year), which is the only automatic year trusted.
 *  - disputed:    they gave different years, so neither is trusted.
 *  - unconfirmed: iTunes had a year but MusicBrainz had none to check it.
 *  - pending:     iTunes had a year; MusicBrainz hasn't been asked yet.
 *  - none:        no year was found at all.
 */
export type YearBasis =
  | 'override'
  | 'agreed'
  | 'disputed'
  | 'unconfirmed'
  | 'pending'
  | 'none';

export interface EffectiveMetadata {
  /** The year to place the video in a decade by, or null if there isn't a trustworthy one. */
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

export function yearBasisOf(row: MusicMetadataFields): YearBasis {
  if (row.overrideYear !== null) return 'override';
  if (row.year === null) return 'none';
  if (row.musicbrainzCheckedAt === null) return 'pending';
  if (row.yearMusicbrainz === null) return 'unconfirmed';
  return agreedYear(row.year, row.yearMusicbrainz) === null ? 'disputed' : 'agreed';
}

export function effectiveMetadata(row: MusicMetadataFields): EffectiveMetadata {
  const yearBasis = yearBasisOf(row);
  const year =
    yearBasis === 'override'
      ? row.overrideYear
      : yearBasis === 'agreed'
        ? agreedYear(row.year, row.yearMusicbrainz)
        : null;

  const bucketsFromOverride = row.overrideGenres !== null;
  const buckets = bucketsFromOverride
    ? [...(row.overrideGenres ?? [])]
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
