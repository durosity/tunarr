import { describe, expect, test } from 'vitest';
import {
  agreedYear,
  effectiveMetadata,
  yearBasisOf,
  type MusicMetadataFields,
} from './effective.ts';

const row = (over: Partial<MusicMetadataFields> = {}): MusicMetadataFields => ({
  status: 'matched',
  year: null,
  yearMusicbrainz: null,
  musicbrainzCheckedAt: 1,
  genres: [],
  christmas: false,
  overrideYear: null,
  overrideGenres: null,
  overrideChristmas: null,
  ...over,
});

describe('agreedYear', () => {
  // Pairs are what iTunes and MusicBrainz really said for songs with known years.
  test.each([
    [2003, 2002, 2002], // 50 Cent, In Da Club (2003)
    [1994, 1994, 1994], // Cotton Eye Joe
    [1991, 1992, 1991], // Smells Like Teen Spirit
    [1995, 1996, 1995], // Wonderwall
  ])('%i and %i agree on %i, taking the earlier', (a, b, expected) => {
    expect(agreedYear(a, b)).toBe(expected);
  });

  test.each([
    [1984, 1993], // Cherish: iTunes had the original, MusicBrainz a reissue
    [1971, 1999], // What's Going On
    [1963, 1994], // Ring of Fire
    [1982, 1993], // Billie Jean
    [1976, 2003], // Dancing Queen
    [1989, 2005], // How to Save a Life: iTunes's bogus compilation year
  ])('%i and %i do not agree, so neither is trusted', (a, b) => {
    expect(agreedYear(a, b)).toBeNull();
  });

  test('needs both', () => {
    expect(agreedYear(1990, null)).toBeNull();
    expect(agreedYear(null, 1990)).toBeNull();
    expect(agreedYear(null, null)).toBeNull();
  });
});

describe('yearBasisOf', () => {
  test('a hand-set year wins over everything', () => {
    expect(yearBasisOf(row({ overrideYear: 1985, year: 1999, yearMusicbrainz: 2005 }))).toBe('override');
  });

  test.each([
    [{ year: 1990, yearMusicbrainz: 1991 }, 'agreed'],
    [{ year: 1984, yearMusicbrainz: 1993 }, 'disputed'],
    [{ year: 1990, yearMusicbrainz: null }, 'unconfirmed'],
    [{ year: 1990, yearMusicbrainz: null, musicbrainzCheckedAt: null }, 'pending'],
    [{ year: null }, 'none'],
  ] as const)('%j -> %s', (over, basis) => {
    expect(yearBasisOf(row(over))).toBe(basis);
  });
});

describe('effectiveMetadata', () => {
  test('uses the year only when both sources agree', () => {
    expect(effectiveMetadata(row({ year: 1991, yearMusicbrainz: 1992 })).year).toBe(1991);
    expect(effectiveMetadata(row({ year: 1984, yearMusicbrainz: 1993 })).year).toBeNull();
    expect(effectiveMetadata(row({ year: 1991, yearMusicbrainz: null })).year).toBeNull();
  });

  test('a hand-set year is used whatever the lookup said', () => {
    const e = effectiveMetadata(row({ overrideYear: 1985, year: 1984, yearMusicbrainz: 1993 }));
    expect(e).toMatchObject({ year: 1985, yearBasis: 'override' });
  });

  test('a hand-set year works for a video that found nothing at all', () => {
    const e = effectiveMetadata(row({ status: 'unmatched', overrideYear: 1977 }));
    expect(e.year).toBe(1977);
  });

  test('genres come from the lookup votes...', () => {
    const e = effectiveMetadata(
      row({ genres: [{ genre: 'Rock', votes: 14 }, { genre: 'Alternative', votes: 8 }] }),
    );
    expect(e.buckets).toEqual(['rock', 'indie_alt']);
    expect(e.bucketsFromOverride).toBe(false);
  });

  test('...unless set by hand, which replaces them entirely', () => {
    const e = effectiveMetadata(
      row({
        genres: [{ genre: 'Rock', votes: 14 }],
        overrideGenres: ['country'],
      }),
    );
    expect(e.buckets).toEqual(['country']);
    expect(e.bucketsFromOverride).toBe(true);
  });

  test('an empty hand-set genre list means "no genre channel", not "use the lookup"', () => {
    const e = effectiveMetadata(
      row({ genres: [{ genre: 'Rock', votes: 14 }], overrideGenres: [] }),
    );
    expect(e.buckets).toEqual([]);
  });

  test('a video that found nothing has no genres of its own', () => {
    expect(
      effectiveMetadata(row({ status: 'unmatched', genres: [{ genre: 'Rock', votes: 9 }] })).buckets,
    ).toEqual([]);
  });

  test('Christmas can be set either way by hand', () => {
    expect(effectiveMetadata(row({ christmas: true, overrideChristmas: false })).christmas).toBe(false);
    expect(effectiveMetadata(row({ christmas: false, overrideChristmas: true })).christmas).toBe(true);
    expect(effectiveMetadata(row({ christmas: true })).christmas).toBe(true);
  });
});
