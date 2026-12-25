/**
 * The name a channel is shown under: in the guide, the channel list, the Plex
 * lineup, the playlist. While an alternate is on a channel (see the alternates
 * feature) that is the alternate's name; a mirror, while the channel it follows
 * is shown under another name, is shown under its own name with that swapped in
 * (see mirrorShownName on the server); otherwise the channel's own.
 *
 * The channel's own `name` is a separate setting that none of this replaces, so
 * it can be edited all year. The one place that shows it rather than this is the
 * Name field on the channel's Properties tab.
 */
export function channelDisplayName(channel: {
  name: string;
  alternateName?: string | null;
  mirrorShownName?: string | null;
}): string {
  const alternate = channel.alternateName?.trim();
  if (alternate) {
    return alternate;
  }
  const mirror = channel.mirrorShownName?.trim();
  return mirror ? mirror : channel.name;
}
