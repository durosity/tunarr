import { describe, expect, test } from 'vitest';
import type { AdBreakConfig } from '@tunarr/types/schemas';
import type { LineupItem } from '../../db/derived_types/Lineup.ts';
import { applyAdBreaksToItems, type FillerCandidate } from './adBreakInjector.ts';

function content(id: string, durationMs: number): LineupItem {
  return { type: 'content', id, durationMs };
}

function breakItem(id: string, durationMs: number): LineupItem {
  return {
    type: 'content',
    id,
    durationMs,
    fillerListId: 'filler-list-1',
    fillerType: 'break',
  };
}

const fillerCandidates: FillerCandidate[] = [
  { uuid: 'ad-1', duration: 10_000 },
  { uuid: 'ad-2', duration: 15_000 },
  { uuid: 'ad-3', duration: 20_000 },
];

const baseConfig = {
  enabled: true,
  fillerListId: 'filler-list-1',
  everyNItems: 2,
} satisfies Pick<AdBreakConfig, 'enabled' | 'fillerListId' | 'everyNItems'>;

describe('applyAdBreaksToItems', () => {
  test('count mode: inserts exactly N ads after every Nth content item', () => {
    const items = [content('p1', 60_000), content('p2', 60_000), content('p3', 60_000), content('p4', 60_000)];
    const config: AdBreakConfig = {
      ...baseConfig,
      target: { mode: 'count', adCount: 2 },
    };

    const result = applyAdBreaksToItems(items, config, fillerCandidates);

    // p1, p2, [2 ads], p3, p4, [2 ads]
    expect(result.items.map((i) => i.id)).toEqual([
      'p1',
      'p2',
      expect.any(String),
      expect.any(String),
      'p3',
      'p4',
      expect.any(String),
      expect.any(String),
    ]);
    expect(result.breaksInserted).toBe(2);
    expect(result.adsInserted).toBe(4);
  });

  test('duration mode: bin-packs filler to fill a fixed target without exceeding it', () => {
    const items = [content('p1', 60_000), content('p2', 60_000)];
    const config: AdBreakConfig = {
      ...baseConfig,
      everyNItems: 1,
      target: { mode: 'duration', breakDurationMs: 25_000 },
    };

    const result = applyAdBreaksToItems(items, config, fillerCandidates);

    // Every break's inserted ads must sum to <= 25_000ms, never over.
    const breakSegments: LineupItem[][] = [];
    let current: LineupItem[] = [];
    for (const item of result.items) {
      if ('fillerType' in item && item.fillerType === 'break') {
        current.push(item);
      } else if (current.length > 0) {
        breakSegments.push(current);
        current = [];
      }
    }
    if (current.length > 0) breakSegments.push(current);

    expect(breakSegments).toHaveLength(2);
    for (const segment of breakSegments) {
      const total = segment.reduce((sum, i) => sum + i.durationMs, 0);
      expect(total).toBeLessThanOrEqual(25_000);
    }
  });

  test('duration mode: a min/max range picks a target via the injected random fn', () => {
    const items = [content('p1', 60_000)];
    const config: AdBreakConfig = {
      ...baseConfig,
      everyNItems: 1,
      target: {
        mode: 'duration',
        breakDurationMinMs: 10_000,
        breakDurationMaxMs: 10_000, // pin the range so the test is exact
      },
    };

    const calls: [number, number][] = [];
    const result = applyAdBreaksToItems(items, config, fillerCandidates, (min, max) => {
      calls.push([min, max]);
      return min; // deterministic
    });

    expect(calls).toEqual([[10_000, 10_000]]);
    // Target is exactly 10_000ms -- only the 10_000ms ad fits (15k and 20k don't).
    const adsInBreak = result.items.filter(
      (i) => 'fillerType' in i && i.fillerType === 'break',
    );
    expect(adsInBreak.map((i) => i.id)).toEqual(['ad-1']);
  });

  test('is idempotent: re-running strips previously-inserted breaks before rebuilding', () => {
    const items = [
      content('p1', 60_000),
      content('p2', 60_000),
      breakItem('ad-1', 10_000), // stale break from a previous run
    ];
    const config: AdBreakConfig = {
      ...baseConfig,
      everyNItems: 2,
      target: { mode: 'count', adCount: 1 },
    };

    const result = applyAdBreaksToItems(items, config, fillerCandidates);

    const breakCount = result.items.filter(
      (i) => 'fillerType' in i && i.fillerType === 'break',
    ).length;
    expect(breakCount).toBe(1); // rebuilt fresh, not 2
  });

  test('existing filler/flex items do not count towards the item spacing', () => {
    const vintageAd: LineupItem = {
      type: 'content',
      id: 'vintage-ad',
      durationMs: 5_000,
      fillerListId: 'vintage-ads-list', // a different, unrelated filler list
      // no fillerType: 'break' -- this is NOT one of ours, so it must
      // neither be stripped nor counted as real content.
    };
    const items = [content('p1', 60_000), vintageAd, content('p2', 60_000)];
    const config: AdBreakConfig = {
      ...baseConfig,
      everyNItems: 2,
      target: { mode: 'count', adCount: 1 },
    };

    const result = applyAdBreaksToItems(items, config, fillerCandidates);

    // The vintage ad must still be present, untouched, and must not have
    // reset or contributed to the content-item spacing count.
    expect(result.items.some((i) => i.id === 'vintage-ad')).toBe(true);
    // p1 and p2 are the only two REAL content items -- the break should land
    // after p2 (the 2nd one), not be thrown off by the filler item in between.
    const ids = result.items.map((i) => i.id);
    expect(ids.indexOf('p2')).toBeLessThan(ids.length - 1);
    expect(result.breaksInserted).toBe(1);
  });

  test('an empty filler list inserts no breaks and leaves content untouched', () => {
    const items = [content('p1', 60_000), content('p2', 60_000)];
    const config: AdBreakConfig = {
      ...baseConfig,
      everyNItems: 2,
      target: { mode: 'count', adCount: 2 },
    };

    const result = applyAdBreaksToItems(items, config, []);

    expect(result.items.map((i) => i.id)).toEqual(['p1', 'p2']);
    expect(result.breaksInserted).toBe(0);
    expect(result.adsInserted).toBe(0);
  });

  test('count mode reshuffles and repeats when the filler list is shorter than adCount', () => {
    const items = [content('p1', 60_000)];
    const config: AdBreakConfig = {
      ...baseConfig,
      everyNItems: 1,
      target: { mode: 'count', adCount: 5 },
    };

    const result = applyAdBreaksToItems(items, config, fillerCandidates);

    // Only 3 distinct ads exist, but 5 were requested -- it should still
    // deliver 5 by reshuffling, not stop short at 3.
    expect(result.adsInserted).toBe(5);
  });

  test('startTimeOffsets are recomputed to match the new item order/durations', () => {
    const items = [content('p1', 60_000), content('p2', 60_000)];
    const config: AdBreakConfig = {
      ...baseConfig,
      everyNItems: 1,
      target: { mode: 'count', adCount: 1 },
    };

    const result = applyAdBreaksToItems(items, config, [
      { uuid: 'ad-1', duration: 10_000 },
    ]);

    expect(result.startTimeOffsets).toEqual(
      result.items.reduce<number[]>(
        (acc, item) => [...acc, acc.at(-1)! + item.durationMs],
        [0],
      ),
    );
  });
});

describe('duration mode: landing inside the requested window', () => {
  // The real lengths of ads from a live run, in ms: 134s, 172s, 252s, 259s.
  // Asked for 8-12 minute breaks, the old greedy packing produced some of 7.
  const realAds: FillerCandidate[] = [
    { uuid: 'a134', duration: 134_000 },
    { uuid: 'a172', duration: 172_000 },
    { uuid: 'a252', duration: 252_000 },
    { uuid: 'a259', duration: 259_000 },
  ];

  const manyItems = (n: number) =>
    Array.from({ length: n }, (_, i) => content(`c${i}`, 200_000));

  /** The total length of each break (each run of consecutive ad items). */
  function breakTotals(items: LineupItem[]): number[] {
    const totals: number[] = [];
    let current = 0;
    for (const item of items) {
      if (item.type === 'content' && item.fillerType === 'break') {
        current += item.durationMs;
      } else if (current > 0) {
        totals.push(current);
        current = 0;
      }
    }
    if (current > 0) totals.push(current);
    return totals;
  }

  const range = (min: number, max: number): AdBreakConfig => ({
    ...baseConfig,
    everyNItems: 1,
    target: {
      mode: 'duration',
      breakDurationMinMs: min,
      breakDurationMaxMs: max,
    },
  });

  test('every break lands inside the window when the ads allow it', () => {
    const result = applyAdBreaksToItems(manyItems(300), range(480_000, 720_000), realAds);

    const totals = breakTotals(result.items);
    expect(totals).toHaveLength(300);
    expect(Math.min(...totals)).toBeGreaterThanOrEqual(480_000);
    expect(Math.max(...totals)).toBeLessThanOrEqual(720_000);
  });

  test('no break ever exceeds the maximum', () => {
    for (const [min, max] of [[240_000, 300_000], [60_000, 200_000], [500_000, 520_000]]) {
      const totals = breakTotals(
        applyAdBreaksToItems(manyItems(150), range(min!, max!), realAds).items,
      );
      expect(Math.max(...totals)).toBeLessThanOrEqual(max!);
    }
  });

  test('a fixed length gets as close as it can without going over', () => {
    const config: AdBreakConfig = {
      ...baseConfig,
      everyNItems: 1,
      target: { mode: 'duration', breakDurationMs: 600_000 },
    };

    const totals = breakTotals(applyAdBreaksToItems(manyItems(200), config, realAds).items);

    expect(Math.max(...totals)).toBeLessThanOrEqual(600_000);
    // Combinations of these four ads reach 596s, so it should get close.
    expect(Math.min(...totals)).toBeGreaterThanOrEqual(520_000);
    expect(totals.reduce((a, b) => a + b, 0) / totals.length).toBeGreaterThan(560_000);
  });

  test('short ads are repeated to fill the window', () => {
    const totals = breakTotals(
      applyAdBreaksToItems(manyItems(50), range(480_000, 720_000), [{ uuid: 'short', duration: 100_000 }]).items,
    );

    expect(Math.min(...totals)).toBeGreaterThanOrEqual(480_000);
    expect(Math.max(...totals)).toBeLessThanOrEqual(720_000);
  });

  test('when the minimum cannot be reached it does the best it can, rather than nothing', () => {
    // One 400s ad: a second would make 800s, over the 720s maximum.
    const result = applyAdBreaksToItems(manyItems(5), range(480_000, 720_000), [{ uuid: 'long', duration: 400_000 }]);

    expect(breakTotals(result.items)).toEqual([400_000, 400_000, 400_000, 400_000, 400_000]);
  });

  test('ads too long for the window are never used, and no break is made', () => {
    const result = applyAdBreaksToItems(manyItems(5), range(60_000, 120_000), [{ uuid: 'huge', duration: 300_000 }]);

    expect(result.breaksInserted).toBe(0);
    expect(result.items).toHaveLength(5);
  });

  test('stays idempotent: re-applying neither stacks breaks nor drifts', () => {
    const first = applyAdBreaksToItems(manyItems(40), range(480_000, 720_000), realAds);
    const second = applyAdBreaksToItems(first.items, range(480_000, 720_000), realAds);

    expect(second.items.filter((i) => i.type === 'content' && i.fillerType !== 'break')).toHaveLength(40);
    expect(breakTotals(second.items)).toHaveLength(40);
  });
});
