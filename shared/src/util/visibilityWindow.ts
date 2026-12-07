/**
 * A channel that is only shown for part of the year, e.g. Christmas channels
 * from 1 December to 26 December. The range repeats every year, is inclusive
 * at both ends, and may cross New Year (20 December to 5 January).
 */

export interface VisibilityWindowLike {
  enabled: boolean;
  startMonth: number;
  startDay: number;
  endMonth: number;
  endDay: number;
}

export interface MonthDay {
  /** 1 to 12. */
  month: number;
  day: number;
}

/** The month and day of a date, in the clock's own (local) time zone. */
export function monthDayOf(date: Date): MonthDay {
  return { month: date.getMonth() + 1, day: date.getDate() };
}

// Orders month/day pairs without caring about the year: 1 Dec is 1201.
const key = (month: number, day: number) => month * 100 + day;

/** Whether `when` falls inside the window, ignoring whether it is enabled. */
export function isWithinVisibilityWindow(
  window: Pick<
    VisibilityWindowLike,
    'startMonth' | 'startDay' | 'endMonth' | 'endDay'
  >,
  when: MonthDay,
): boolean {
  const start = key(window.startMonth, window.startDay);
  const end = key(window.endMonth, window.endDay);
  const t = key(when.month, when.day);
  return start <= end
    ? t >= start && t <= end
    : // Crosses New Year: in range from the start to year end, and from year
      // start to the end.
      t >= start || t <= end;
}

/**
 * True when a window is set and enabled and `when` is outside it: the channel
 * should be hidden. A missing or disabled window never hides anything.
 */
export function isHiddenByVisibilityWindow(
  window: VisibilityWindowLike | null | undefined,
  when: MonthDay,
): boolean {
  return !!window?.enabled && !isWithinVisibilityWindow(window, when);
}

/** The most days a month can have (February counted as 29, for leap years). */
export const MAX_DAYS_IN_MONTH = [
  0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
] as const;
