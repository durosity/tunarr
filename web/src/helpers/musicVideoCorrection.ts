/**
 * Working out what to send when someone edits a music video's row. Kept out
 * of the component so the rules can be tested: the point is to send only
 * what the person actually changed, since a field that is sent becomes a
 * correction that overrides every future lookup.
 */
import type { MusicGenreBucket } from '@tunarr/types/schemas';

export interface CorrectableItem {
  /** The year in use now (trusted, or set by hand), if any. */
  year: number | null;
  overrideYear: number | null;
  overrideGenres: MusicGenreBucket[] | null;
  overrideChristmas: boolean | null;
  /** The genre channels it's on now. */
  buckets: MusicGenreBucket[];
  christmas: boolean;
}

export interface CorrectionInput {
  /** What's in the year box. */
  year: string;
  genres: MusicGenreBucket[];
  christmas: boolean;
}

export interface CorrectionPatch {
  overrideYear?: number | null;
  overrideGenres?: MusicGenreBucket[] | null;
  overrideChristmas?: boolean | null;
}

export const MIN_YEAR = 1900;
export const MAX_YEAR = 2100;

/** An empty box is a valid "no year"; anything else must be a plausible whole year. */
export function parseYear(text: string): { value: number | null; valid: boolean } {
  const trimmed = text.trim();
  if (trimmed === '') {
    return { value: null, valid: true };
  }
  const value = Number(trimmed);
  return {
    value,
    valid: Number.isInteger(value) && value >= MIN_YEAR && value <= MAX_YEAR,
  };
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');

/**
 * The correction for what's been edited: only the fields that differ from
 * what's in use now. Clearing the year box clears a year set by hand.
 */
export function buildCorrection(
  item: CorrectableItem,
  input: CorrectionInput,
): { patch: CorrectionPatch; dirty: boolean; yearValid: boolean } {
  const { value: year, valid: yearValid } = parseYear(input.year);
  const patch: CorrectionPatch = {};

  if (yearValid && year !== (item.overrideYear ?? item.year)) {
    // An emptied box can only mean "clear my correction": with no year
    // set by hand there is nothing to clear, and an untrusted year isn't
    // one the person can remove.
    if (year !== null || item.overrideYear !== null) {
      patch.overrideYear = year;
    }
  }
  if (!sameSet(input.genres, item.buckets)) {
    patch.overrideGenres = input.genres;
  }
  if (input.christmas !== item.christmas) {
    patch.overrideChristmas = input.christmas;
  }

  return { patch, dirty: Object.keys(patch).length > 0, yearValid };
}

/** Clears every correction the video has. */
export function buildUndo(item: CorrectableItem): CorrectionPatch {
  return {
    ...(item.overrideYear !== null ? { overrideYear: null } : {}),
    ...(item.overrideGenres !== null ? { overrideGenres: null } : {}),
    ...(item.overrideChristmas !== null ? { overrideChristmas: null } : {}),
  };
}

/**
 * "This year is right": keeps the year in use and records that someone has
 * checked it, which takes it off the unverified list. Null if there is no year
 * to confirm, or it was already set by hand.
 */
export function buildConfirm(item: CorrectableItem): CorrectionPatch | null {
  return item.overrideYear === null && item.year !== null
    ? { overrideYear: item.year }
    : null;
}

export const hasCorrection = (item: CorrectableItem) =>
  item.overrideYear !== null ||
  item.overrideGenres !== null ||
  item.overrideChristmas !== null;
