import { describe, expect, test } from 'vitest';
import {
  buildConfirm,
  buildCorrection,
  buildUndo,
  hasCorrection,
  parseYear,
  type CorrectableItem,
} from './musicVideoCorrection.ts';

const item = (over: Partial<CorrectableItem> = {}): CorrectableItem => ({
  year: null,
  overrideYear: null,
  overrideGenres: null,
  overrideChristmas: null,
  buckets: ['rock'],
  christmas: false,
  ...over,
});

const input = (over: Partial<Parameters<typeof buildCorrection>[1]> = {}) => ({
  year: '',
  genres: ['rock' as const],
  christmas: false,
  ...over,
});

describe('parseYear', () => {
  test.each([
    ['1985', 1985, true],
    [' 1985 ', 1985, true],
    ['', null, true],
    ['   ', null, true],
    ['1899', 1899, false],
    ['2101', 2101, false],
    ['19.5', 19.5, false],
    ['nineteen', NaN, false],
  ])('%j', (text, value, valid) => {
    const parsed = parseYear(text);
    expect(parsed.valid).toBe(valid);
    expect(parsed.value).toEqual(value);
  });
});

describe('buildCorrection', () => {
  test('nothing edited, nothing to send', () => {
    expect(buildCorrection(item(), input())).toEqual({
      patch: {},
      dirty: false,
      yearValid: true,
    });
  });

  test('typing a year where none is in use sets one', () => {
    expect(buildCorrection(item(), input({ year: '1985' })).patch).toEqual({
      overrideYear: 1985,
    });
  });

  test('leaving the trusted year as it is does not turn it into a correction', () => {
    // 1991 was agreed by both sources; it is shown, and merely left alone.
    expect(buildCorrection(item({ year: 1991 }), input({ year: '1991' }))).toMatchObject({
      patch: {},
      dirty: false,
    });
  });

  test('changing the trusted year corrects it', () => {
    expect(buildCorrection(item({ year: 1991 }), input({ year: '1992' })).patch).toEqual({
      overrideYear: 1992,
    });
  });

  test('changing a year set by hand updates it, and emptying the box clears it', () => {
    const corrected = item({ year: 1985, overrideYear: 1985 });
    expect(buildCorrection(corrected, input({ year: '1986' })).patch).toEqual({ overrideYear: 1986 });
    expect(buildCorrection(corrected, input({ year: '' })).patch).toEqual({ overrideYear: null });
  });

  test('emptying the box when there is no hand-set year to clear sends nothing', () => {
    // The year shown was the trusted one (or none): there is no correction to remove.
    expect(buildCorrection(item({ year: 1991 }), input({ year: '' })).patch).toEqual({});
  });

  test('an invalid year is not sent, and says so', () => {
    expect(buildCorrection(item(), input({ year: '1800' }))).toEqual({
      patch: {},
      dirty: false,
      yearValid: false,
    });
  });

  test('changed genres are sent as the whole list, whichever way they changed', () => {
    expect(buildCorrection(item(), input({ genres: ['rock', 'pop'] })).patch).toEqual({
      overrideGenres: ['rock', 'pop'],
    });
    // Un-ticking everything is a deliberate "no genre channel", not "unchanged".
    expect(buildCorrection(item(), input({ genres: [] })).patch).toEqual({ overrideGenres: [] });
  });

  test('the same genres in a different order are not a change', () => {
    expect(
      buildCorrection(item({ buckets: ['rock', 'pop'] }), input({ genres: ['pop', 'rock'] })).dirty,
    ).toBe(false);
  });

  test('Christmas is sent only when it differs from what is in use', () => {
    expect(buildCorrection(item(), input({ christmas: true })).patch).toEqual({ overrideChristmas: true });
    expect(buildCorrection(item({ christmas: true }), input({ christmas: false })).patch).toEqual({
      overrideChristmas: false,
    });
    expect(buildCorrection(item({ christmas: true }), input({ christmas: true })).dirty).toBe(false);
  });

  test('several changes at once are sent together', () => {
    expect(
      buildCorrection(item(), input({ year: '1977', genres: ['country'], christmas: true })).patch,
    ).toEqual({ overrideYear: 1977, overrideGenres: ['country'], overrideChristmas: true });
  });
});

describe('buildUndo / hasCorrection', () => {
  test('clears exactly the corrections that exist', () => {
    expect(buildUndo(item({ overrideYear: 1985, overrideChristmas: false }))).toEqual({
      overrideYear: null,
      overrideChristmas: null,
    });
    expect(buildUndo(item({ overrideGenres: ['pop'] }))).toEqual({ overrideGenres: null });
    expect(buildUndo(item())).toEqual({});
  });

  test('a hand-set "false" Christmas is still a correction', () => {
    expect(hasCorrection(item({ overrideChristmas: false }))).toBe(true);
    expect(hasCorrection(item({ overrideGenres: [] }))).toBe(true);
    expect(hasCorrection(item())).toBe(false);
  });
});

describe('buildConfirm', () => {
  test('keeps the year in use as a correction, so it counts as checked', () => {
    expect(buildConfirm(item({ year: 1984 }))).toEqual({ overrideYear: 1984 });
  });

  test('has nothing to confirm without a year', () => {
    expect(buildConfirm(item({ year: null }))).toBeNull();
  });

  test('has nothing to confirm when the year was already set by hand', () => {
    expect(buildConfirm(item({ year: 1984, overrideYear: 1984 }))).toBeNull();
  });
});
