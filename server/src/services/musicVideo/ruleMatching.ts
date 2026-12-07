import type { MusicChannelRule } from '@tunarr/types/schemas';
import { effectiveMetadata, type MusicMetadataFields } from './effective.ts';
import { decadeOf } from './genreBuckets.ts';
import { looksLikeChristmas } from './titleParsing.ts';

export interface MusicVideoCandidate {
  /** Where the file is, as the media server reports it. */
  path: string;
  /** What we know about it, if anything has been looked up or corrected. */
  meta?: MusicMetadataFields;
}

const includesAny = (haystack: string, needles: readonly string[]) => {
  const h = haystack.toLowerCase();
  return needles.some((n) => h.includes(n.toLowerCase()));
};

/**
 * A video matches if it meets EVERY part of the rule that is set. A rule
 * with no decades or genres (a "Mix" channel) takes everything the path
 * filters allow, looked up or not. One that does ask for a decade needs a
 * year we trust (both sources agreeing, or one set by hand); one that asks
 * for a genre needs genres from the lookup or set by hand. Christmas songs
 * never match: they have channels of their own. A video can be marked
 * Christmas, or marked NOT Christmas despite its name, by hand.
 */
export function matchesMusicRule(
  rule: MusicChannelRule,
  candidate: MusicVideoCandidate,
): boolean {
  const { path, meta } = candidate;
  const effective = meta ? effectiveMetadata(meta) : undefined;

  const christmas =
    meta?.overrideChristmas != null
      ? meta.overrideChristmas
      : (effective?.christmas ?? false) || looksLikeChristmas(path);
  if (christmas) {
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
  if (!effective) {
    return false;
  }

  if (wantsDecade) {
    if (effective.year === null) {
      return false;
    }
    if (!rule.decades!.includes(decadeOf(effective.year))) {
      return false;
    }
  }

  if (wantsGenre && !rule.genres!.some((g) => effective.buckets.includes(g))) {
    return false;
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
