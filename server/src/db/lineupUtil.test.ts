import { describe, expect, test, vi } from 'vitest';
import type { LineupItem } from './derived_types/Lineup.ts';
import {
  buildMirrorItems,
  lineupPoolSignature,
  mirrorPool,
} from './lineupUtil.ts';

const content = (id: string, durationMs = 60_000): LineupItem => ({
  type: 'content',
  id,
  durationMs,
});

const adBreak = (id: string, durationMs = 15_000): LineupItem => ({
  type: 'content',
  id,
  durationMs,
  fillerListId: 'ads',
  fillerType: 'break',
});

describe('mirrorPool', () => {
  test('drops ad-break items but keeps everything else', () => {
    const otherFiller: LineupItem = {
      type: 'content',
      id: 'vintage',
      durationMs: 5_000,
      fillerListId: 'vintage-ads',
      fillerType: 'mid',
    };
    const items = [
      content('a'),
      adBreak('ad1'),
      otherFiller,
      { type: 'offline', durationMs: 1_000 } satisfies LineupItem,
      content('b'),
    ];

    expect(mirrorPool(items).map((i) => (i.type === 'content' ? i.id : i.type)))
      .toEqual(['a', 'vintage', 'offline', 'b']);
  });
});

describe('lineupPoolSignature', () => {
  test('is the same for the same content in any order', () => {
    const a = [content('a'), content('b'), content('c')];
    const b = [content('c'), content('a'), content('b')];
    expect(lineupPoolSignature(a)).toBe(lineupPoolSignature(b));
  });

  test('ignores ad breaks, so inserting or removing them is not a change', () => {
    const plain = [content('a'), content('b')];
    const withAds = [content('a'), adBreak('ad1'), content('b'), adBreak('ad2')];
    expect(lineupPoolSignature(withAds)).toBe(lineupPoolSignature(plain));
  });

  test('changes when content is added or removed', () => {
    const base = [content('a'), content('b')];
    expect(lineupPoolSignature([...base, content('c')])).not.toBe(
      lineupPoolSignature(base),
    );
    expect(lineupPoolSignature([content('a')])).not.toBe(
      lineupPoolSignature(base),
    );
  });

  test('changes when an item is swapped for a different program', () => {
    expect(lineupPoolSignature([content('a'), content('b')])).not.toBe(
      lineupPoolSignature([content('a'), content('x')]),
    );
  });

  test('changes when an item duration changes', () => {
    expect(lineupPoolSignature([content('a', 60_000)])).not.toBe(
      lineupPoolSignature([content('a', 61_000)]),
    );
  });

  test('counts duplicates, so a repeated program is a different pool', () => {
    expect(lineupPoolSignature([content('a'), content('a')])).not.toBe(
      lineupPoolSignature([content('a')]),
    );
  });

  test('treats redirects and offline items as content of their own kind', () => {
    const redirect: LineupItem = {
      type: 'redirect',
      channel: '11111111-1111-4111-8111-111111111111',
      durationMs: 30_000,
    };
    const offline: LineupItem = { type: 'offline', durationMs: 30_000 };
    expect(lineupPoolSignature([redirect])).not.toBe(
      lineupPoolSignature([offline]),
    );
  });
});

describe('buildMirrorItems', () => {
  test('holds exactly the source pool, minus ad breaks', () => {
    const source = [
      content('a'),
      content('b'),
      adBreak('ad1'),
      content('c'),
      content('d'),
    ];

    const mirror = buildMirrorItems(source);

    expect(mirror).toHaveLength(4);
    expect(lineupPoolSignature(mirror)).toBe(lineupPoolSignature(source));
    expect(
      mirror.some((i) => i.type === 'content' && i.fillerType === 'break'),
    ).toBe(false);
  });

  test('shuffles (Math.random pinned to 0 gives a known rotation)', () => {
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      const mirror = buildMirrorItems([
        content('a'),
        content('b'),
        content('c'),
        content('d'),
      ]);
      expect(mirror.map((i) => (i.type === 'content' ? i.id : ''))).toEqual([
        'b',
        'c',
        'd',
        'a',
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  test('does not mutate the source items', () => {
    const source = [content('a'), content('b'), content('c')];
    const before = source.map((i) => (i.type === 'content' ? i.id : ''));
    buildMirrorItems(source);
    expect(source.map((i) => (i.type === 'content' ? i.id : ''))).toEqual(
      before,
    );
  });
});
