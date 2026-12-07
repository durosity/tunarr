/**
 * Whether a music video belongs on a rule-based channel. Pure, so the rules
 * (every part must hold, a song can have several genres, Christmas never)
 * are tested directly rather than through the database.
 */
import type { MusicChannelRule } from '@tunarr/types/schemas';
import type { MusicVideoMetadataRow } from '../../db/schema/MusicVideoMetadata.ts';
import { bucketsForVotes, decadeOf } from './genreBuckets.ts';
import { looksLikeChristmas } from './titleParsing.ts';

export interface MusicVideoCandidate {
  /** Where the file is, as the media server reports it. */
  path: string;
  /** What we've looked up for it, if anything has been. */
  meta?: Pick<
    MusicVideoMetadataRow,
    'status' | 'year' | 'genres' | 'christmas'
  >;
}

const includesAny = (haystack: string, needles: readonly string[]) => {
  const h = haystack.toLowerCase();
  return needles.some((n) => h.includes(n.toLowerCase()));
};

/**
 * A video matches if it meets EVERY part of the rule that is set. A rule
 * with no decades or genres (a "Mix" channel) takes everything the path
 * filters allow, looked up or not; one that does ask for a decade or genre
 * can only take videos we have a confident lookup for. Christmas songs never
 * match, whatever the rule: they have channels of their own.
 */
export function matchesMusicRule(
  rule: MusicChannelRule,
  candidate: MusicVideoCandidate,
): boolean {
  const { path, meta } = candidate;

  if (meta?.christmas || looksLikeChristmas(path)) {
    return false;
  }

  if (rule.pathIncludes?.length && !includesAny(path, rule.pathIncludes)) {
    return false;
  }
  if (rule.pathExcludes?.length && includesAny(path, rule.pathExcludes)) {
    return false;
  }

  const wantsDecade = !!rule.decades?.length;
  const wantsGenre = !!rule.genres?.length;
  if (!wantsDecade && !wantsGenre) {
    return true;
  }

  if (meta?.status !== 'matched') {
    return false;
  }

  if (wantsDecade) {
    if (meta.year === null) {
      return false;
    }
    if (!rule.decades!.includes(decadeOf(meta.year))) {
      return false;
    }
  }

  if (wantsGenre) {
    const buckets = bucketsForVotes(meta.genres ?? []);
    if (!rule.genres!.some((g) => buckets.includes(g))) {
      return false;
    }
  }

  return true;
}

/**
 * Whether a rule says anything a channel could be built from: a decade, a
 * genre or a folder to take videos from. A rule with only exclusions would
 * take every video there is, so it is not one.
 */
export function isMeaningfulMusicRule(rule: MusicChannelRule): boolean {
  return !!(
    rule.decades?.length ||
    rule.genres?.length ||
    rule.pathIncludes?.length
  );
}

/**
 * What to store for a rule that came in with a channel save. The edit form
 * sends every field it has, so a channel with no rule arrives with an EMPTY
 * one: that must mean "no rule" (and clear any existing one), or saving any
 * ordinary channel would turn it into a rule channel with a locked lineup.
 * `undefined`, meaning the request didn't mention it, leaves it unchanged.
 */
export function normalizeMusicRule(
  rule: MusicChannelRule | undefined,
): MusicChannelRule | null | undefined {
  if (rule === undefined) {
    return undefined;
  }
  return isMeaningfulMusicRule(rule) ? rule : null;
}
