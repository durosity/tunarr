/**
 * The name a channel is shown under: in the guide, the channel list, the Plex
 * lineup, the playlist. While an alternate is on a channel (see the alternates
 * feature) that is the alternate's name; otherwise the channel's own.
 *
 * The channel's own `name` is a separate setting that an alternate never
 * replaces, so it can be edited all year. The one place that shows it rather
 * than this is the Name field on the channel's Properties tab.
 */
export function channelDisplayName(channel: {
  name: string;
  alternateName?: string | null;
}): string {
  const shown = channel.alternateName?.trim();
  return shown ? shown : channel.name;
}
