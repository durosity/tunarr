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
      { hours: 6, entries: [entry('Hits')] },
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
    const blocks = buildGuideBlocks({ hours: 4, entries: [entry('x')] }, 'M', from, to, zone);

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
      { hours: 5, entries: [entry('x')] },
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
      { hours: 24, entries: [entry('Today')] },
      'M',
      at('2026-12-25T09:00'),
      at('2026-12-25T10:00'),
      zone,
    );

    expect(spans(blocks)).toEqual(['12-25 00:00-00:00']);
  });

  test('the entries are used in turn through the day, starting again when they run out', () => {
    const blocks = buildGuideBlocks(
      { hours: 6, entries: [entry('Night'), entry('Morning', 'Wake up')] },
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
      { hours: 12, entries: [entry('', '  The best of 90s music  '), entry('  Evening  ')] },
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
      { hours: 6, entries: [entry('x')] },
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
      { hours: 6, entries: [entry('x')] },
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
    expect(buildGuideBlocks({ hours: 2, entries: [entry('x')] }, 'M', t, t, zone)).toEqual([]);
    expect(buildGuideBlocks({ hours: 2, entries: [] }, 'M', t, t + 3_600_000, zone)).toEqual([]);
  });
});
