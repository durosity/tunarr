import { describe, expect, test } from 'vitest';
import {
  isHiddenByVisibilityWindow,
  isWithinVisibilityWindow,
  monthDayOf,
  type VisibilityWindowLike,
} from './visibilityWindow.js';

const win = (
  startMonth: number,
  startDay: number,
  endMonth: number,
  endDay: number,
  enabled = true,
): VisibilityWindowLike => ({ enabled, startMonth, startDay, endMonth, endDay });

const on = (month: number, day: number) => ({ month, day });

describe('isWithinVisibilityWindow', () => {
  // Christmas: 1 December to 26 December.
  const christmas = win(12, 1, 12, 26);

  test.each([
    [on(12, 1), true], // the first day counts
    [on(12, 14), true],
    [on(12, 26), true], // and so does the last
    [on(11, 30), false],
    [on(12, 27), false],
    [on(7, 4), false],
    [on(1, 1), false],
  ])('1-26 Dec on %j -> %s', (when, expected) => {
    expect(isWithinVisibilityWindow(christmas, when)).toBe(expected);
  });

  describe('a range across New Year (20 Dec to 5 Jan)', () => {
    const winter = win(12, 20, 1, 5);

    test.each([
      [on(12, 19), false],
      [on(12, 20), true],
      [on(12, 31), true],
      [on(1, 1), true],
      [on(1, 5), true],
      [on(1, 6), false],
      [on(6, 15), false],
    ])('%j -> %s', (when, expected) => {
      expect(isWithinVisibilityWindow(winter, when)).toBe(expected);
    });
  });

  test('a single day', () => {
    const halloween = win(10, 31, 10, 31);
    expect(isWithinVisibilityWindow(halloween, on(10, 31))).toBe(true);
    expect(isWithinVisibilityWindow(halloween, on(10, 30))).toBe(false);
    expect(isWithinVisibilityWindow(halloween, on(11, 1))).toBe(false);
  });

  test('a range inside one month', () => {
    const w = win(2, 10, 2, 20);
    expect(isWithinVisibilityWindow(w, on(2, 14))).toBe(true);
    expect(isWithinVisibilityWindow(w, on(2, 21))).toBe(false);
  });

  test('a range across several months', () => {
    const summer = win(6, 21, 9, 22);
    expect(isWithinVisibilityWindow(summer, on(8, 1))).toBe(true);
    expect(isWithinVisibilityWindow(summer, on(10, 1))).toBe(false);
  });

  test('the whole year is always in range', () => {
    const always = win(1, 1, 12, 31);
    for (const [m, d] of [[1, 1], [6, 30], [12, 31]]) {
      expect(isWithinVisibilityWindow(always, on(m!, d!))).toBe(true);
    }
  });

  test('29 February is a real day', () => {
    expect(isWithinVisibilityWindow(win(2, 28, 3, 1), on(2, 29))).toBe(true);
  });
});

describe('isHiddenByVisibilityWindow', () => {
  const christmas = win(12, 1, 12, 26);

  test('hidden outside the window, shown inside it', () => {
    expect(isHiddenByVisibilityWindow(christmas, on(7, 4))).toBe(true);
    expect(isHiddenByVisibilityWindow(christmas, on(12, 7))).toBe(false);
  });

  test('a disabled window hides nothing, whatever its dates', () => {
    expect(isHiddenByVisibilityWindow({ ...christmas, enabled: false }, on(7, 4))).toBe(false);
  });

  test('no window hides nothing', () => {
    expect(isHiddenByVisibilityWindow(undefined, on(7, 4))).toBe(false);
    expect(isHiddenByVisibilityWindow(null, on(7, 4))).toBe(false);
  });
});

describe('monthDayOf', () => {
  test('is the local month and day, with January as 1', () => {
    expect(monthDayOf(new Date(2026, 0, 5, 23, 59))).toEqual({ month: 1, day: 5 });
    expect(monthDayOf(new Date(2026, 11, 26, 0, 0))).toEqual({ month: 12, day: 26 });
  });
});
