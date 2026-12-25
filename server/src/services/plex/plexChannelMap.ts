import { getChannelId } from '../../util/channels.ts';

/**
 * What Plex's "Channel Matching" screen sends when it is saved:
 *
 *   PUT /media/grabbers/devices/{device}/channelmap
 *     ?channelsEnabled=1,2,3,...            every channel that is ticked
 *     &channelMappingByKey[1]=C1.49.tunarr.com   the guide entry it uses
 *     &channelMapping[1]=1
 *     ...
 *
 * It names the *complete* set of ticked channels, so a save that lists only a
 * new one would untick everything else. Always send the whole set.
 *
 * A channel's guide entry is a fixed function of its number
 * (`getChannelId`), so it is computed, never looked up.
 */
export function buildChannelMapQuery(numbers: readonly number[]): string {
  const parts = [`channelsEnabled=${numbers.join('%2C')}`];
  for (const n of numbers) {
    parts.push(
      `channelMappingByKey%5B${n}%5D=${encodeURIComponent(getChannelId(n))}`,
      `channelMapping%5B${n}%5D=${n}`,
    );
  }
  return parts.join('&');
}

export type LeftAloneReason =
  | 'excluded'
  | 'previously-offered'
  | 'not-scanned-by-plex'
  | 'no-guide-yet';

export interface ChannelMapInput {
  /** Channels Tunarr offers Plex as tuner channels (not hidden). */
  tunerNumbers: readonly number[];
  /** Channels ticked in Plex now. */
  enabled: readonly number[];
  /** Channels this feature has already added, or been told to leave alone. */
  offered: readonly number[];
  /** Channels to leave alone this time. */
  exclude?: readonly number[];
  /** Tuner channels Plex has scanned, if known. A new channel needs a rescan first. */
  plexTuner?: readonly number[];
  /** Guide entries Plex holds, if known. A new channel's arrive after a guide reload. */
  plexGuideIds?: readonly string[];
}

export interface ChannelMapPlan {
  /** The complete set to send, ascending. Everything already ticked stays ticked. */
  send: number[];
  /** Newly ticked by this plan. */
  added: number[];
  /** Not ticked, and why. */
  leftAlone: { number: number; reason: LeftAloneReason }[];
}

/**
 * Adds channels, and only ever adds: a channel already ticked stays ticked,
 * and one that was ticked off on purpose is not ticked again, because it is
 * remembered as already offered.
 */
export function planChannelMap(input: ChannelMapInput): ChannelMapPlan {
  const enabled = new Set(input.enabled);
  const offered = new Set(input.offered);
  const exclude = new Set(input.exclude ?? []);
  const plexTuner = input.plexTuner ? new Set(input.plexTuner) : undefined;
  const guide = input.plexGuideIds ? new Set(input.plexGuideIds) : undefined;

  const added: number[] = [];
  const leftAlone: ChannelMapPlan['leftAlone'] = [];
  const tuner = [...new Set(input.tunerNumbers)].sort((a, b) => a - b);

  for (const n of tuner) {
    if (enabled.has(n)) continue;
    if (exclude.has(n)) {
      leftAlone.push({ number: n, reason: 'excluded' });
    } else if (offered.has(n)) {
      leftAlone.push({ number: n, reason: 'previously-offered' });
    } else if (plexTuner && !plexTuner.has(n)) {
      leftAlone.push({ number: n, reason: 'not-scanned-by-plex' });
    } else if (guide && !guide.has(getChannelId(n))) {
      leftAlone.push({ number: n, reason: 'no-guide-yet' });
    } else {
      added.push(n);
    }
  }

  // What Plex's own screen would send: ticked channels that still exist in
  // Plex's tuner list, plus the new ones.
  const keep = plexTuner
    ? input.enabled.filter((n) => plexTuner.has(n))
    : [...input.enabled];
  const send = [...new Set([...keep, ...added])].sort((a, b) => a - b);

  return { send, added, leftAlone };
}
