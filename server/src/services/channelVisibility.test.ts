import { VisibilityWindowSchema } from '@tunarr/types/schemas';
import { describe, expect, test } from 'vitest';
import { isChannelHidden, isHiddenByDateRange } from './channelVisibility.ts';

const christmas = {
  enabled: true,
  startMonth: 12,
  startDay: 1,
  endMonth: 12,
  endDay: 26,
};

// Local-time dates, because the server's clock zone is what decides "today".
const july4 = new Date(2026, 6, 4, 12, 0);
const dec7 = new Date(2026, 11, 7, 12, 0);
const dec26late = new Date(2026, 11, 26, 23, 59);
const dec27early = new Date(2026, 11, 27, 0, 1);

describe('isHiddenByDateRange', () => {
  test('hidden outside the range, visible inside it', () => {
    expect(isHiddenByDateRange({ visibilityWindow: christmas }, july4)).toBe(true);
    expect(isHiddenByDateRange({ visibilityWindow: christmas }, dec7)).toBe(false);
  });

  test('the last day runs right up to midnight, and the next day starts hidden', () => {
    expect(isHiddenByDateRange({ visibilityWindow: christmas }, dec26late)).toBe(false);
    expect(isHiddenByDateRange({ visibilityWindow: christmas }, dec27early)).toBe(true);
  });

  test('a disabled range, or none, hides nothing', () => {
    expect(isHiddenByDateRange({ visibilityWindow: { ...christmas, enabled: false } }, july4)).toBe(false);
    expect(isHiddenByDateRange({ visibilityWindow: null }, july4)).toBe(false);
    expect(isHiddenByDateRange({}, july4)).toBe(false);
  });
});

describe('isChannelHidden', () => {
  test('Stealth hides a channel whatever its date range says', () => {
    expect(isChannelHidden({ stealth: true, visibilityWindow: christmas }, dec7)).toBe(true);
    expect(isChannelHidden({ stealth: true }, dec7)).toBe(true);
  });

  test('outside its date range hides a channel that is not stealth', () => {
    expect(isChannelHidden({ stealth: false, visibilityWindow: christmas }, july4)).toBe(true);
  });

  test('inside its date range a non-stealth channel is shown', () => {
    expect(isChannelHidden({ stealth: false, visibilityWindow: christmas }, dec7)).toBe(false);
  });

  test('a channel with neither is shown', () => {
    expect(isChannelHidden({ stealth: false }, july4)).toBe(false);
    expect(isChannelHidden({ stealth: null, visibilityWindow: null }, july4)).toBe(false);
  });

  test('turning the date range off leaves Stealth exactly as it was', () => {
    const channel = { stealth: true, visibilityWindow: { ...christmas, enabled: false } };
    expect(isChannelHidden(channel, dec7)).toBe(true);
    expect(isChannelHidden({ ...channel, stealth: false }, july4)).toBe(false);
  });
});

describe('VisibilityWindowSchema', () => {
  // What the channel edit form sends for a channel that has no date range. If
  // this were rejected, saving ANY channel would fail, as happened with ad breaks.
  const FORM_DEFAULT = { enabled: false, startMonth: 12, startDay: 1, endMonth: 12, endDay: 26 };

  test('accepts the form default for a channel with no date range', () => {
    expect(VisibilityWindowSchema.safeParse(FORM_DEFAULT).success).toBe(true);
  });

  test('accepts a range across New Year and a single day', () => {
    expect(VisibilityWindowSchema.safeParse({ ...christmas, startDay: 20, endMonth: 1, endDay: 5 }).success).toBe(true);
    expect(VisibilityWindowSchema.safeParse({ ...christmas, startMonth: 10, startDay: 31, endMonth: 10, endDay: 31 }).success).toBe(true);
  });

  test('accepts 29 February, which only exists in some years', () => {
    expect(VisibilityWindowSchema.safeParse({ ...christmas, startMonth: 2, startDay: 29, endMonth: 3, endDay: 5 }).success).toBe(true);
  });

  test.each([
    [{ startMonth: 2, startDay: 30 }, 'startDay'],
    [{ endMonth: 4, endDay: 31 }, 'endDay'],
    [{ startMonth: 13 }, 'startMonth'],
    [{ startMonth: 0 }, 'startMonth'],
    [{ endDay: 0 }, 'endDay'],
    [{ startDay: 32 }, 'startDay'],
    [{ startDay: 1.5 }, 'startDay'],
  ])('rejects %j', (bad, field) => {
    const result = VisibilityWindowSchema.safeParse({ ...christmas, ...bad });
    expect(result.success).toBe(false);
    expect(result.error?.issues.some((i) => i.path[0] === field)).toBe(true);
  });
});
