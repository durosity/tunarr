export interface AlternateWindow {
  enabled: boolean;
  startMonth: number;
  startDay: number;
  endMonth: number;
  endDay: number;
}

const monthShort = (month: number, locale?: string) =>
  new Date(2000, month - 1, 1).toLocaleString(locale, { month: 'short' });

/** "1 Dec – 25 Dec": the days an alternate applies on, every year. */
export function describeWindow(
  window: Pick<
    AlternateWindow,
    'startMonth' | 'startDay' | 'endMonth' | 'endDay'
  >,
  locale?: string,
): string {
  return `${window.startDay} ${monthShort(window.startMonth, locale)} – ${window.endDay} ${monthShort(window.endMonth, locale)}`;
}

/**
 * The new `order` values needed to move one alternate up or down the list
 * (lower is earlier, and wins when dates overlap). Only alternates whose order
 * actually changes are returned, and the result is empty at either end.
 *
 * Orders are renumbered by position, not swapped: two alternates with the same
 * order (which the server allows) would otherwise swap with no effect.
 */
export function moveAlternate(
  alternates: readonly { id: string; order: number }[],
  id: string,
  direction: 'up' | 'down',
): { id: string; order: number }[] {
  const sorted = [...alternates].sort((a, b) => a.order - b.order);
  const from = sorted.findIndex((a) => a.id === id);
  const to = direction === 'up' ? from - 1 : from + 1;
  if (from < 0 || to < 0 || to >= sorted.length) {
    return [];
  }
  const moved = [...sorted];
  const item = moved.splice(from, 1)[0];
  if (item === undefined) {
    return [];
  }
  moved.splice(to, 0, item);
  return moved
    .map((a, index) => ({ id: a.id, order: index }))
    .filter((next) => alternates.find((a) => a.id === next.id)?.order !== next.order);
}

/**
 * Whether a channel can have alternate programming of its own.
 *
 * Not an alternate (an alternate can't have alternates), and not a mirror: a
 * mirror shuffles whatever the channel it follows is showing, which already
 * includes that channel's own alternates, so the only thing to change about a
 * mirror is which channel it follows.
 *
 * A channel that is showing a MIRROR alternate looks like a mirror, but only
 * for the time being: it has an alternate name set, which a genuine mirror
 * never has, so it can still manage its alternates.
 */
export function canHaveAlternates(channel: {
  alternateOfChannelId?: string | null;
  mirrorOfChannelId?: string | null;
  alternateName?: string | null;
}): boolean {
  if (channel.alternateOfChannelId) {
    return false;
  }
  if (channel.mirrorOfChannelId && !channel.alternateName) {
    return false;
  }
  return true;
}
