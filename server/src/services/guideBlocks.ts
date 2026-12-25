import dayjs from '@/util/dayjs.js';
import type { GuideBlocks } from '@tunarr/types/schemas';

export interface GuideBlock {
  startMs: number;
  stopMs: number;
  title: string;
  description?: string;
}

/**
 * The guide blocks that cover [fromMs, toMs): long stretches of the same text
 * in place of a channel's real, tiny programmes.
 *
 * Blocks start at local midnight and are `hours` long, so 2 gives 00:00 to
 * 02:00, 02:00 to 04:00 and so on. A block never runs over midnight, so a
 * length that doesn't divide the day leaves a shorter last block, and the day
 * after starts afresh. (On a day of 23 or 25 hours, because the clocks change,
 * the last block is shortened or there is one extra short block, so the day
 * still ends at midnight.)
 *
 * Within a day, the n-th block uses the n-th entry, starting again from the
 * first when the entries run out, so the same time of day always says the same
 * thing. A blank title is the channel's own name; a blank description is none.
 *
 * The first block starts at or before `fromMs` and the last ends at or after
 * `toMs`, so the guide has no gaps at either end.
 */
export function buildGuideBlocks(
  config: Pick<GuideBlocks, 'hours' | 'entries'>,
  channelName: string,
  fromMs: number,
  toMs: number,
  // The time zone whose midnights the blocks follow. The server's own unless
  // given, which is what is wanted outside tests.
  zone?: string,
): GuideBlock[] {
  const blocks: GuideBlock[] = [];
  if (!(toMs > fromMs) || config.entries.length === 0) {
    return blocks;
  }
  const hours = Math.max(1, Math.floor(config.hours));

  const inZone = (ms: number) => (zone ? dayjs(ms).tz(zone) : dayjs(ms));
  let dayStart = inZone(fromMs).startOf('day');
  while (dayStart.valueOf() < toMs) {
    const nextMidnight = dayStart.add(1, 'day').startOf('day');
    for (let index = 0; ; index++) {
      const start = dayStart.add(index * hours, 'hour');
      if (start.valueOf() >= nextMidnight.valueOf()) {
        break;
      }
      // The last block of the day always meets midnight, whatever its length.
      const nextStart = dayStart.add((index + 1) * hours, 'hour');
      const stop =
        nextStart.valueOf() >= nextMidnight.valueOf() ? nextMidnight : nextStart;
      if (stop.valueOf() <= fromMs) {
        continue;
      }
      if (start.valueOf() >= toMs) {
        return blocks;
      }
      const entry = config.entries[index % config.entries.length]!;
      const title = entry.title.trim();
      const description = entry.description.trim();
      blocks.push({
        startMs: start.valueOf(),
        stopMs: stop.valueOf(),
        title: title === '' ? channelName : title,
        ...(description === '' ? {} : { description }),
      });
    }
    dayStart = nextMidnight;
  }
  return blocks;
}
