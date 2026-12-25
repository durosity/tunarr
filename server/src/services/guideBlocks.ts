import dayjs from '@/util/dayjs.js';
import type { GuideBlocks } from '@tunarr/types/schemas';

export interface GuideBlock {
  startMs: number;
  stopMs: number;
  title: string;
  description?: string;
}

/**
 * Blocks of exactly `hours`, from local midnight. See buildGuideBlocks.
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
function buildAlignedGuideBlocks(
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

const QUARTER_HOUR = 15 * 60_000;
const HOUR = 60 * 60_000;

// A small, fixed hash so a channel's blocks are the same every time, on every
// machine and across restarts, and never shuffle when the guide is rebuilt.
function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A number in [0, 1) that depends only on the seed and the tag. */
function unit(seed: string, tag: string | number): number {
  let t = (hash32(`${seed}:${tag}`) + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * Blocks that look like a real guide's: this channel's own start time, and
 * lengths that vary a little, instead of every channel's blocks starting on the
 * hour and lasting exactly the same.
 *
 * Block k nominally starts k * hours after a fixed moment, pushed later by a
 * per-channel offset (the same for all its blocks) and then moved by up to a
 * quarter of its length either way (a different amount for each block, at most
 * an hour for the long ones), so a 2-hour block runs from 1 to 3 hours. Every
 * boundary lands on a quarter hour. Each boundary depends only on the seed (the
 * channel) and its number, so the same channel always gets the same blocks
 * whichever stretch of time is asked for, and blocks run on across midnight.
 */
function buildStaggeredGuideBlocks(
  config: Pick<GuideBlocks, 'hours' | 'entries'>,
  channelName: string,
  fromMs: number,
  toMs: number,
  seed: string,
): GuideBlock[] {
  const blocks: GuideBlock[] = [];
  const nominal = Math.max(1, Math.floor(config.hours)) * HOUR;
  const phase =
    Math.floor(unit(seed, 'phase') * (nominal / QUARTER_HOUR)) * QUARTER_HOUR;
  const swing =
    Math.floor(Math.min(nominal / 4, HOUR) / QUARTER_HOUR) * QUARTER_HOUR;
  const boundary = (k: number) =>
    k * nominal +
    phase +
    (swing === 0
      ? 0
      : Math.round(((unit(seed, k) * 2 - 1) * swing) / QUARTER_HOUR) *
        QUARTER_HOUR);

  let k = Math.floor((fromMs - phase - swing) / nominal) - 1;
  for (; ; k++) {
    const start = boundary(k);
    const stop = boundary(k + 1);
    if (stop <= fromMs) {
      continue;
    }
    if (start >= toMs) {
      break;
    }
    const entry =
      config.entries[
        ((k % config.entries.length) + config.entries.length) %
          config.entries.length
      ]!;
    const title = entry.title.trim();
    const description = entry.description.trim();
    blocks.push({
      startMs: start,
      stopMs: stop,
      title: title === '' ? channelName : title,
      ...(description === '' ? {} : { description }),
    });
  }
  return blocks;
}

/**
 * The guide blocks that cover [fromMs, toMs): long stretches of the same text
 * in place of a channel's real, tiny programmes.
 *
 * Staggered (the default): see buildStaggeredGuideBlocks, with `seed` (the
 * channel's id) deciding when this channel's blocks start. Not staggered
 * (`stagger: false`): blocks of exactly `hours` from local midnight, the same on
 * every channel.
 *
 * Either way the first block starts at or before `fromMs` and the last ends at
 * or after `toMs`, so the guide has no gaps; the entries are used in turn; a
 * blank title is the channel's own name and a blank description is none.
 */
export function buildGuideBlocks(
  config: Pick<GuideBlocks, 'hours' | 'entries' | 'stagger'>,
  channelName: string,
  fromMs: number,
  toMs: number,
  // The time zone whose midnights unstaggered blocks follow. The server's own
  // unless given, which is what is wanted outside tests.
  zone?: string,
  // What makes one channel's staggered blocks differ from another's.
  seed = '',
): GuideBlock[] {
  if (!(toMs > fromMs) || config.entries.length === 0) {
    return [];
  }
  return config.stagger === false
    ? buildAlignedGuideBlocks(config, channelName, fromMs, toMs, zone)
    : buildStaggeredGuideBlocks(config, channelName, fromMs, toMs, seed);
}
