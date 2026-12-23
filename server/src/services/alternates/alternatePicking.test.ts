import { describe, expect, test } from 'vitest';
import { pickAlternate, type PickableAlternate } from './alternatePicking.ts';

const alt = (
  id: string,
  order: number,
  startMonth: number,
  startDay: number,
  endMonth: number,
  endDay: number,
  enabled = true,
): PickableAlternate => ({
  id,
  order,
  window: { enabled, startMonth, startDay, endMonth, endDay },
});

const on = (month: number, day: number) => ({ month, day });

const christmas = alt('christmas', 1, 12, 1, 12, 25);
const easter = alt('easter', 2, 4, 1, 4, 20);

describe('pickAlternate', () => {
  test('none applies outside every range', () => {
    expect(pickAlternate([christmas, easter], on(7, 4))).toBeNull();
  });

  test('picks the one whose dates include the day', () => {
    expect(pickAlternate([christmas, easter], on(12, 10))).toBe('christmas');
    expect(pickAlternate([christmas, easter], on(4, 5))).toBe('easter');
  });

  test('both end days count: the channel is back on the 26th, not the 25th', () => {
    expect(pickAlternate([christmas], on(12, 1))).toBe('christmas');
    expect(pickAlternate([christmas], on(12, 25))).toBe('christmas');
    expect(pickAlternate([christmas], on(12, 26))).toBeNull();
    expect(pickAlternate([christmas], on(11, 30))).toBeNull();
  });

  test('a range across New Year', () => {
    const winter = alt('winter', 1, 12, 20, 1, 5);
    expect(pickAlternate([winter], on(1, 3))).toBe('winter');
    expect(pickAlternate([winter], on(12, 31))).toBe('winter');
    expect(pickAlternate([winter], on(1, 6))).toBeNull();
  });

  test('when dates overlap, the earlier one in the order wins', () => {
    const promo = alt('promo', 0, 12, 10, 12, 31);
    expect(pickAlternate([christmas, promo], on(12, 15))).toBe('promo');
    // ...and the order is what decides, not the list position.
    expect(pickAlternate([promo, christmas], on(12, 5))).toBe('christmas');
  });

  test('a switched-off alternate never applies, so the next one can', () => {
    const off = alt('off', 0, 12, 1, 12, 25, false);
    expect(pickAlternate([off, christmas], on(12, 10))).toBe('christmas');
    expect(pickAlternate([off], on(12, 10))).toBeNull();
  });

  test('no alternates, no pick', () => {
    expect(pickAlternate([], on(12, 10))).toBeNull();
  });
});
