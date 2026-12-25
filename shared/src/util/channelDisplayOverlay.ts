import type {
  ChannelAlternateOverlay,
  ChannelIcon,
  GuideBlocks,
  Watermark,
} from '@tunarr/types';

// While an alternate is on a channel, it can add its own thumbnail, watermark
// and guide blocks. They are shown instead of the channel's own, which are never
// replaced (so they stay editable all year). These pick the one in force; the
// one place that wants the channel's own is its settings screen.

// A channel that always has a thumbnail of its own always has one in force.
export function channelDisplayIcon<
  T extends {
    icon: ChannelIcon;
    alternateOverlay?: ChannelAlternateOverlay | null;
  },
>(channel: T): ChannelIcon;
export function channelDisplayIcon<
  T extends {
    icon?: ChannelIcon | null;
    alternateOverlay?: ChannelAlternateOverlay | null;
  },
>(channel: T): ChannelIcon | undefined;
export function channelDisplayIcon(channel: {
  icon?: ChannelIcon | null;
  alternateOverlay?: ChannelAlternateOverlay | null;
}): ChannelIcon | undefined {
  return channel.alternateOverlay?.icon ?? channel.icon ?? undefined;
}

export function channelDisplayWatermark<
  T extends {
    watermark?: Watermark | null;
    alternateOverlay?: ChannelAlternateOverlay | null;
  },
>(channel: T): Watermark | undefined {
  return channel.alternateOverlay?.watermark ?? channel.watermark ?? undefined;
}

/** The guide blocks in force, whether or not they are switched on. */
export function channelGuideBlocks<
  T extends {
    guideBlocks?: GuideBlocks | null;
    alternateOverlay?: ChannelAlternateOverlay | null;
  },
>(channel: T): GuideBlocks | undefined {
  return channel.alternateOverlay?.guideBlocks ?? channel.guideBlocks ?? undefined;
}
