import type { ChannelAlternateOverlay, ChannelIcon, Watermark } from '@tunarr/types';
import type { GuideBlocks } from '@tunarr/types/schemas';

/**
 * What an alternate adds to its channel while it is showing, besides its
 * programming and name: its thumbnail, its watermark and its guide blocks.
 *
 * Each is added only where the alternate has one of its own. An alternate with
 * no thumbnail set, no watermark switched on or no guide blocks switched on
 * leaves the channel's own in force, so an alternate that only changes the
 * programming doesn't blank the channel's look. (An alternate therefore can't
 * switch the channel's own watermark or blocks off; it can only replace them.)
 *
 * Returns null when it adds nothing.
 */
export function alternateOverlayOf(alt: {
  icon?: Pick<ChannelIcon, 'path'> | null;
  watermark?: Pick<Watermark, 'enabled'> | null;
  guideBlocks?: Pick<GuideBlocks, 'enabled'> | null;
}): ChannelAlternateOverlay | null {
  const overlay: ChannelAlternateOverlay = {};
  const iconPath = alt.icon?.path;
  if (typeof iconPath === 'string' && iconPath.trim() !== '') {
    overlay.icon = alt.icon as ChannelIcon;
  }
  if (alt.watermark?.enabled) {
    overlay.watermark = alt.watermark as Watermark;
  }
  if (alt.guideBlocks?.enabled) {
    overlay.guideBlocks = alt.guideBlocks as GuideBlocks;
  }
  return Object.keys(overlay).length > 0 ? overlay : null;
}
