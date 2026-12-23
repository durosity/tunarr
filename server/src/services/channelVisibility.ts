/**
 * Whether a channel is hidden from the guide, the playlist and the lineup
 * right now. A channel is hidden if its Stealth switch is on, or if it has a
 * date range and today is outside it. Kept as separate facts, so switching the
 * date range off never loses what the Stealth switch was set to.
 */
import type { VisibilityWindow } from '@tunarr/types/schemas';
import {
  isHiddenByVisibilityWindow,
  monthDayOf,
} from '@tunarr/shared/util';

export interface HasVisibility {
  stealth?: boolean | null;
  visibilityWindow?: VisibilityWindow | null;
  /** An alternate (see ChannelAlternatesService) is never shown as a channel. */
  alternateOfChannelId?: string | null;
}

/** Hidden only because today is outside the channel's date range. */
export function isHiddenByDateRange(
  channel: Pick<HasVisibility, 'visibilityWindow'>,
  now: Date = new Date(),
): boolean {
  return isHiddenByVisibilityWindow(channel.visibilityWindow, monthDayOf(now));
}

/** Hidden for any reason: Stealth, or outside its date range. */
export function isChannelHidden(
  channel: HasVisibility,
  now: Date = new Date(),
): boolean {
  return (
    !!channel.stealth ||
    !!channel.alternateOfChannelId ||
    isHiddenByDateRange(channel, now)
  );
}
