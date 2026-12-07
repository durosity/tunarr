import { describe, expect, test } from 'vitest';
import type { Lineup, LineupItem } from '../db/derived_types/Lineup.ts';
import { calculateStartTimeOffsets } from '../db/lineupUtil.ts';
import { calculateStreamDuration } from '../stream/StreamProgramCalculator.ts';
import { isFillerItem, planSkip, SkipError } from './channelSkip.ts';

const content = (id: string, durationMs: number): LineupItem => ({
  type: 'content',
  id,
  durationMs,
});

const filler = (id: string, durationMs: number): LineupItem => ({
  type: 'content',
  id,
  durationMs,
  fillerListId: 'ads',
  fillerType: 'break',
});

function lineupOf(items: LineupItem[]): Lineup {
  return {
    items,
    startTimeOffsets: calculateStartTimeOffsets(items),
  } as unknown as Lineup;
}

const total = (items: LineupItem[]) =>
  items.reduce((sum, i) => sum + i.durationMs, 0);

// A: 60s  B: 40s (an ad)  C: 60s  D: 100s  -> a 260s cycle
const items = [
  content('A', 60_000),
  filler('B', 40_000),
  content('C', 60_000),
  content('D', 100_000),
];
const lineup = lineupOf(items);
const duration = total(items);
const start = 1_000_000_000;

const plan = (over: Partial<Parameters<typeof planSkip>[0]> = {}) =>
  planSkip({
    now: start + 20_000, // 20s into A
    channelStartTime: start,
    channelDuration: duration,
    lineup,
    ...over,
  });

describe('planSkip', () => {
  test('skips the rest of the current item, landing on the next', () => {
    const p = plan();

    expect(p.skipped.map((s) => s.index)).toEqual([0]);
    expect(p.advanceMs).toBe(40_000); // the 40s of A that hadn't played
    expect(p.landedIndex).toBe(1);
    expect(p.newStartTime).toBe(start - 40_000);
  });

  test('count skips that many whole items after the current one', () => {
    const p = plan({ count: 2 });

    expect(p.skipped.map((s) => s.index)).toEqual([0, 1]);
    expect(p.advanceMs).toBe(40_000 + 40_000);
    expect(p.landedIndex).toBe(2);
  });

  test('skipFiller carries on past ads to real content', () => {
    // Without it, skipping A lands on the ad break B.
    expect(plan().landedIndex).toBe(1);

    const p = plan({ skipFiller: true });
    expect(p.skipped.map((s) => s.index)).toEqual([0, 1]);
    expect(p.landedIndex).toBe(2);
    expect(p.advanceMs).toBe(40_000 + 40_000);
  });

  test('wraps from the last item back to the first', () => {
    // 20s into D, which is at offset 160s.
    const p = plan({ now: start + 160_000 + 20_000 });

    expect(p.skipped.map((s) => s.index)).toEqual([3]);
    expect(p.landedIndex).toBe(0);
    expect(p.advanceMs).toBe(80_000);
  });

  test('gives the same answer however many cycles have elapsed', () => {
    const first = plan();
    const later = plan({ now: start + 20_000 + 37 * duration });

    expect(later.advanceMs).toBe(first.advanceMs);
    expect(later.landedIndex).toBe(first.landedIndex);
  });

  test('after applying the plan the stream is at the start of the landed item', () => {
    // Every position in two full cycles, in awkward steps.
    for (let offset = 0; offset < 2 * duration; offset += 7_919) {
      const now = start + offset;
      for (const opts of [{}, { count: 2 }, { skipFiller: true }]) {
        const p = plan({ now, ...opts });
        const after = calculateStreamDuration(
          now,
          p.newStartTime,
          duration,
          lineup,
        );

        expect(after.currentProgramIndex).toBe(p.landedIndex);
        expect(after.timeElapsed).toBe(0);
      }
    }
  });

  test('moves on from the stream\'s early-exit tail the same way the stream does', () => {
    // A long item with under a second left is treated by the stream as
    // already over; the next item is what is "playing", so that is what a
    // skip must jump over -- not the sliver of the old one.
    const long = [content('L', 600_000), content('M', 60_000), content('N', 60_000)];
    const l = lineupOf(long);
    const now = start + 599_500; // 0.5s from the end of L, inside the 999ms slack

    const p = planSkip({
      now,
      channelStartTime: start,
      channelDuration: total(long),
      lineup: l,
    });

    expect(p.skipped[0]!.index).toBe(1);
    expect(p.landedIndex).toBe(2);
  });

  describe('refuses what cannot be skipped', () => {
    test('a channel with fewer than two items', () => {
      expect(() =>
        planSkip({
          now: start,
          channelStartTime: start,
          channelDuration: 60_000,
          lineup: lineupOf([content('only', 60_000)]),
        }),
      ).toThrow(SkipError);
    });

    test.each([0, -1, 1.5, 4, 99])('count of %s', (count) => {
      expect(() => plan({ count })).toThrow(SkipError);
    });

    test('a start time in the future', () => {
      expect(() => plan({ now: start - 1 })).toThrow(/future/);
    });

    test('a channel with no duration', () => {
      expect(() => plan({ channelDuration: 0 })).toThrow(SkipError);
    });
  });

  test('skipFiller terminates on a lineup that is all filler', () => {
    const all = [filler('f1', 30_000), filler('f2', 30_000), filler('f3', 30_000)];

    const p = planSkip({
      now: start + 10_000,
      channelStartTime: start,
      channelDuration: total(all),
      lineup: lineupOf(all),
      skipFiller: true,
    });

    expect(Number.isFinite(p.advanceMs)).toBe(true);
    expect(p.skipped.length).toBeLessThanOrEqual(all.length + 1);
  });
});

describe('isFillerItem', () => {
  test('plain content is not filler', () => {
    expect(isFillerItem(content('a', 1_000))).toBe(false);
  });

  test('anything from a filler list, or with a filler type, is', () => {
    expect(isFillerItem(filler('a', 1_000))).toBe(true);
    expect(
      isFillerItem({ type: 'content', id: 'a', durationMs: 1, fillerListId: 'x' }),
    ).toBe(true);
    expect(
      isFillerItem({ type: 'content', id: 'a', durationMs: 1, fillerType: 'mid' }),
    ).toBe(true);
  });

  test('offline and redirect items are not filler', () => {
    expect(isFillerItem({ type: 'offline', durationMs: 1_000 })).toBe(false);
    expect(
      isFillerItem({
        type: 'redirect',
        channel: '11111111-1111-4111-8111-111111111111',
        durationMs: 1_000,
      }),
    ).toBe(false);
  });
});
