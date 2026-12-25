import dayjs from '@/util/dayjs.js';
import { buildGuideBlocks } from './guideBlocks.ts';

const zone = 'Europe/London';
const at = (iso: string) => dayjs.tz(iso, zone).valueOf();
const hhmm = (ms: number) => dayjs(ms).tz(zone).format('MM-DD HH:mm');
const spans = (blocks: ReturnType<typeof buildGuideBlocks>) =>
  blocks.map((b) => `${hhmm(b.startMs)}-${hhmm(b.stopMs).slice(6)}`);
const entry = (title: string, description = '') => ({ title, description });

describe('buildGuideBlocks', () => {
  test('blocks start at midnight and are the given length', () => {
    const blocks = buildGuideBlocks(
      { stagger: false, hours: 6, entries: [entry('Hits')] },
      'Music',
      at('2026-12-25T00:00'),
      at('2026-12-26T00:00'),
      zone,
    );

    expect(spans(blocks)).toEqual([
      '12-25 00:00-06:00',
      '12-25 06:00-12:00',
      '12-25 12:00-18:00',
      '12-25 18:00-00:00',
    ]);
  });

  test('blocks join end to end with no gaps, and cover the whole range', () => {
    const from = at('2026-12-25T13:37');
    const to = at('2026-12-27T02:10');
    const blocks = buildGuideBlocks({ stagger: false, hours: 4, entries: [entry('x')] }, 'M', from, to, zone);

    expect(blocks[0]!.startMs).toBeLessThanOrEqual(from);
    expect(blocks.at(-1)!.stopMs).toBeGreaterThanOrEqual(to);
    for (let i = 1; i < blocks.length; i++) {
      expect(blocks[i]!.startMs).toBe(blocks[i - 1]!.stopMs);
    }
    // The first block is the one that contains the start, so it starts on a
    // block boundary even though the range doesn't.
    expect(hhmm(blocks[0]!.startMs)).toBe('12-25 12:00');
  });

  test('a length that does not divide the day leaves a short last block, and the next day starts afresh', () => {
    const blocks = buildGuideBlocks(
      { stagger: false, hours: 5, entries: [entry('x')] },
      'M',
      at('2026-12-25T00:00'),
      at('2026-12-26T06:00'),
      zone,
    );

    expect(spans(blocks)).toEqual([
      '12-25 00:00-05:00',
      '12-25 05:00-10:00',
      '12-25 10:00-15:00',
      '12-25 15:00-20:00',
      '12-25 20:00-00:00',
      '12-26 00:00-05:00',
      '12-26 05:00-10:00',
    ]);
  });

  test('one block can cover a whole day', () => {
    const blocks = buildGuideBlocks(
      { stagger: false, hours: 24, entries: [entry('Today')] },
      'M',
      at('2026-12-25T09:00'),
      at('2026-12-25T10:00'),
      zone,
    );

    expect(spans(blocks)).toEqual(['12-25 00:00-00:00']);
  });

  test('the entries are used in turn through the day, starting again when they run out', () => {
    const blocks = buildGuideBlocks(
      { stagger: false, hours: 6, entries: [entry('Night'), entry('Morning', 'Wake up')] },
      'M',
      at('2026-12-25T00:00'),
      at('2026-12-26T06:00'),
      zone,
    );

    expect(blocks.map((b) => b.title)).toEqual([
      'Night', 'Morning', 'Night', 'Morning', // day 1
      'Night',                                // day 2 starts again from the first
    ]);
    expect(blocks[1]!.description).toBe('Wake up');
    expect(blocks[0]!.description).toBeUndefined();
  });

  test('a blank title is the channel name, and text is trimmed', () => {
    const blocks = buildGuideBlocks(
      { stagger: false, hours: 12, entries: [entry('', '  The best of 90s music  '), entry('  Evening  ')] },
      '90s Music',
      at('2026-12-25T00:00'),
      at('2026-12-26T00:00'),
      zone,
    );

    expect(blocks[0]!.title).toBe('90s Music');
    expect(blocks[0]!.description).toBe('The best of 90s music');
    expect(blocks[1]!.title).toBe('Evening');
  });

  test('a day when the clocks go back (25 hours) still ends at midnight', () => {
    // 25 October 2026: the clocks go back at 02:00 BST.
    const blocks = buildGuideBlocks(
      { stagger: false, hours: 6, entries: [entry('x')] },
      'M',
      at('2026-10-25T00:00'),
      at('2026-10-26T00:00'),
      zone,
    );

    expect(hhmm(blocks[0]!.startMs)).toBe('10-25 00:00');
    expect(hhmm(blocks.at(-1)!.stopMs)).toBe('10-26 00:00');
    for (let i = 1; i < blocks.length; i++) {
      expect(blocks[i]!.startMs).toBe(blocks[i - 1]!.stopMs);
    }
  });

  test('a day when the clocks go forward (23 hours) still ends at midnight', () => {
    // 29 March 2026: the clocks go forward at 01:00 GMT.
    const blocks = buildGuideBlocks(
      { stagger: false, hours: 6, entries: [entry('x')] },
      'M',
      at('2026-03-29T00:00'),
      at('2026-03-30T00:00'),
      zone,
    );

    expect(hhmm(blocks[0]!.startMs)).toBe('03-29 00:00');
    expect(hhmm(blocks.at(-1)!.stopMs)).toBe('03-30 00:00');
    for (let i = 1; i < blocks.length; i++) {
      expect(blocks[i]!.startMs).toBe(blocks[i - 1]!.stopMs);
    }
  });

  test('gives nothing for an empty range or no entries', () => {
    const t = at('2026-12-25T10:00');
    expect(buildGuideBlocks({ stagger: false, hours: 2, entries: [entry('x')] }, 'M', t, t, zone)).toEqual([]);
    expect(buildGuideBlocks({ stagger: false, hours: 2, entries: [] }, 'M', t, t + 3_600_000, zone)).toEqual([]);
  });
});

describe('staggered blocks (the default)', () => {
  const day = at('2026-12-25T00:00');
  const week = day + 7 * 24 * 3_600_000;
  const build = (seed: string, hours = 2, from = day, to = week) =>
    buildGuideBlocks({ hours, entries: [entry('x')] }, 'M', from, to, zone, seed);

  test('the same channel always gets the same blocks', () => {
    expect(build('channel-a')).toEqual(build('channel-a'));
  });

  test('a different stretch of time gets the same blocks where they overlap', () => {
    const whole = build('channel-a');
    const later = build('channel-a', 2, day + 3 * 24 * 3_600_000 + 5 * 3_600_000, day + 4 * 24 * 3_600_000);

    for (const block of later) {
      expect(whole).toContainEqual(block);
    }
  });

  test('different channels start their blocks at different times', () => {
    const firstStarts = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(
      (id) => build(`channel-${id}`)[1]!.startMs,
    );

    expect(new Set(firstStarts).size).toBeGreaterThan(4);
  });

  test('blocks join end to end, cover the range, and run on across midnight', () => {
    const from = at('2026-12-25T13:37');
    const to = at('2026-12-27T02:10');
    const blocks = build('channel-a', 2, from, to);

    expect(blocks[0]!.startMs).toBeLessThanOrEqual(from);
    expect(blocks.at(-1)!.stopMs).toBeGreaterThanOrEqual(to);
    for (let i = 1; i < blocks.length; i++) {
      expect(blocks[i]!.startMs).toBe(blocks[i - 1]!.stopMs);
    }
    // At least one runs across a midnight: they are not cut there.
    const midnight = at('2026-12-26T00:00');
    expect(blocks.some((b) => b.startMs < midnight && b.stopMs > midnight)).toBe(true);
  });

  test('lengths vary, within a quarter either way of the length asked for', () => {
    const lengths = build('channel-a', 2).map((b) => (b.stopMs - b.startMs) / 3_600_000);

    // Asked for 2 hours: each is 1 to 3 hours, and they are not all the same.
    expect(Math.min(...lengths)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...lengths)).toBeLessThanOrEqual(3);
    expect(new Set(lengths).size).toBeGreaterThan(2);
  });

  test('every boundary is on a quarter hour', () => {
    for (const seed of ['a', 'b', 'c']) {
      for (const hours of [1, 2, 3, 6, 24]) {
        for (const b of build(`channel-${seed}`, hours)) {
          expect(b.startMs % 900_000).toBe(0);
          expect(b.stopMs % 900_000).toBe(0);
        }
      }
    }
  });

  test('the shortest block length keeps blocks to at least half an hour', () => {
    const lengths = build('channel-a', 1).map((b) => b.stopMs - b.startMs);

    expect(Math.min(...lengths)).toBeGreaterThanOrEqual(1_800_000);
    expect(Math.max(...lengths)).toBeLessThanOrEqual(5_400_000);
  });

  test('a whole-day block varies by no more than an hour', () => {
    const lengths = build('channel-a', 24).map((b) => (b.stopMs - b.startMs) / 3_600_000);

    expect(Math.min(...lengths)).toBeGreaterThanOrEqual(22);
    expect(Math.max(...lengths)).toBeLessThanOrEqual(26);
  });

  test('the entries are used in turn', () => {
    const blocks = buildGuideBlocks(
      { hours: 2, entries: [entry('A'), entry('B'), entry('C')] },
      'M',
      day,
      day + 24 * 3_600_000,
      zone,
      'channel-a',
    );

    expect(blocks.map((b) => b.title).slice(0, 6)).toHaveLength(6);
    for (let i = 1; i < blocks.length; i++) {
      const next = { A: 'B', B: 'C', C: 'A' }[blocks[i - 1]!.title];
      expect(blocks[i]!.title).toBe(next);
    }
  });

  test('is the default: blocks are staggered unless switched off', () => {
    const a = buildGuideBlocks({ hours: 2, entries: [entry('x')] }, 'M', day, day + 86_400_000, zone, 'channel-a');
    const off = buildGuideBlocks({ hours: 2, entries: [entry('x')], stagger: false }, 'M', day, day + 86_400_000, zone, 'channel-a');

    expect(a).not.toEqual(off);
    expect(off[0]!.startMs).toBe(day); // midnight, exactly the hours asked for
  });
});
