/**
 * The name a channel is shown under to the outside: in the guide, the Plex
 * lineup, the playlist. While an alternate is on a channel that is the
 * alternate's name; otherwise it is the channel's own. The channel's own `name`
 * is a separate setting that is never replaced, so it can be edited all year.
 */
export function channelDisplayName(channel: {
  name: string;
  alternateName?: string | null;
}): string {
  const shown = channel.alternateName?.trim();
  return shown ? shown : channel.name;
}
