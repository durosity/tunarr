import { describe, expect, test } from 'vitest';
import { canHaveAlternates, describeWindow, moveAlternate } from './alternates.ts';

describe('describeWindow', () => {
  test('says the days, day first', () => {
    expect(
      describeWindow({ startMonth: 12, startDay: 1, endMonth: 12, endDay: 25 }, 'en-GB'),
    ).toBe('1 Dec – 25 Dec');
  });

  test('a range across New Year reads naturally', () => {
    expect(
      describeWindow({ startMonth: 12, startDay: 20, endMonth: 1, endDay: 5 }, 'en-GB'),
    ).toBe('20 Dec – 5 Jan');
  });
});

describe('moveAlternate', () => {
  const list = [
    { id: 'a', order: 0 },
    { id: 'b', order: 1 },
    { id: 'c', order: 2 },
  ];

  test('moving down swaps with the next and changes only those two', () => {
    expect(moveAlternate(list, 'a', 'down')).toEqual([
      { id: 'b', order: 0 },
      { id: 'a', order: 1 },
    ]);
  });

  test('moving up swaps with the previous', () => {
    expect(moveAlternate(list, 'c', 'up')).toEqual([
      { id: 'c', order: 1 },
      { id: 'b', order: 2 },
    ]);
  });

  test('nothing to do at either end', () => {
    expect(moveAlternate(list, 'a', 'up')).toEqual([]);
    expect(moveAlternate(list, 'c', 'down')).toEqual([]);
  });

  test('an unknown alternate changes nothing', () => {
    expect(moveAlternate(list, 'zzz', 'up')).toEqual([]);
  });

  test('works from the list in any input order', () => {
    expect(moveAlternate([list[2]!, list[0]!, list[1]!], 'b', 'up')).toEqual([
      { id: 'b', order: 0 },
      { id: 'a', order: 1 },
    ]);
  });

  test('alternates sharing an order are renumbered so the move has an effect', () => {
    // The server allows ties, so swapping the two equal values would do nothing.
    const tied = [
      { id: 'x', order: 5 },
      { id: 'y', order: 5 },
    ];
    const result = moveAlternate(tied, 'y', 'up');
    const orderOf = (id: string) => result.find((r) => r.id === id)?.order;
    expect(orderOf('y')).toBeLessThan(orderOf('x')!);
  });
});

describe('canHaveAlternates', () => {
  test('an ordinary channel can', () => {
    expect(canHaveAlternates({})).toBe(true);
    expect(canHaveAlternates({ mirrorOfChannelId: null, alternateOfChannelId: null })).toBe(true);
  });

  test('a mirror cannot: it follows whatever its source is doing', () => {
    expect(canHaveAlternates({ mirrorOfChannelId: 'source-1' })).toBe(false);
  });

  test('an alternate cannot have alternates', () => {
    expect(canHaveAlternates({ alternateOfChannelId: 'parent-1' })).toBe(false);
  });

  test('a channel only looking like a mirror because it is showing a mirror alternate still can', () => {
    expect(
      canHaveAlternates({ mirrorOfChannelId: 'source-1', alternateName: 'Christmas Mix' }),
    ).toBe(true);
  });
});
