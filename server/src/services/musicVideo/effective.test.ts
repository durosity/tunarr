import { describe, expect, test } from 'vitest';
import {
  agreedYear,
  effectiveMetadata,
  isYearConfirmed,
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
  tagYear: null,
  tagGenres: null,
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
  test('uses the iTunes year, confirmed or not, and says which', () => {
    // Both sources agree: confirmed (the earlier of the two).
    expect(effectiveMetadata(row({ year: 1992, yearMusicbrainz: 1991 }))).toMatchObject({
      year: 1991,
      yearBasis: 'agreed',
    });
    // MusicBrainz disagrees: iTunes's year is still used, but unconfirmed.
    expect(effectiveMetadata(row({ year: 1984, yearMusicbrainz: 1993 }))).toMatchObject({
      year: 1984,
      yearBasis: 'disputed',
    });
    // MusicBrainz had nothing, or hasn't been asked: iTunes's year, unconfirmed.
    expect(effectiveMetadata(row({ year: 1991, yearMusicbrainz: null }))).toMatchObject({
      year: 1991,
      yearBasis: 'unconfirmed',
    });
    expect(
      effectiveMetadata(row({ year: 1991, yearMusicbrainz: null, musicbrainzCheckedAt: null })),
    ).toMatchObject({ year: 1991, yearBasis: 'pending' });
  });

  test('no iTunes year means no year', () => {
    expect(effectiveMetadata(row({ year: null, yearMusicbrainz: 1990 }))).toMatchObject({
      year: null,
      yearBasis: 'none',
    });
  });

  test('MusicBrainz\'s year is never used on its own, only to confirm', () => {
    expect(effectiveMetadata(row({ year: 1984, yearMusicbrainz: 1993 })).year).not.toBe(1993);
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

describe('implausible years', () => {
  test('a placeholder year (iTunes gives 1900 for an undated song) is treated as no year', () => {
    // Real data: Republica - Ready to Go, iTunes 1900, MusicBrainz 1996.
    expect(effectiveMetadata(row({ year: 1900, yearMusicbrainz: 1996 }))).toMatchObject({
      year: null,
      yearBasis: 'none',
    });
  });

  test('a year just inside the limit is used', () => {
    expect(effectiveMetadata(row({ year: 1920, yearMusicbrainz: 1920 })).year).toBe(1920);
  });

  test('a year set by hand is never second-guessed', () => {
    expect(effectiveMetadata(row({ year: 1900, overrideYear: 1996 })).year).toBe(1996);
  });
});

describe('isYearConfirmed', () => {
  test.each([
    ['override', true],
    ['agreed', true],
    ['disputed', false],
    ['unconfirmed', false],
    ['pending', false],
    ['none', false],
  ] as const)('%s -> %s', (basis, expected) => {
    expect(isYearConfirmed(basis)).toBe(expected);
  });
});

describe("a file's own tags", () => {
  test('a tagged year is used and counts as confirmed, with no lookup needed', () => {
    const r = row({ tagYear: 1997, status: 'unmatched', musicbrainzCheckedAt: null });
    expect(yearBasisOf(r)).toBe('tagged');
    expect(isYearConfirmed('tagged')).toBe(true);
    expect(effectiveMetadata(r).year).toBe(1997);
  });

  test('the tag wins over what the lookups said, even when they agree on something else', () => {
    const r = row({ tagYear: 1993, year: 2018, yearMusicbrainz: 2018 });
    expect(effectiveMetadata(r)).toMatchObject({ year: 1993, yearBasis: 'tagged' });
  });

  test('a year set by hand still wins over the tag', () => {
    const r = row({ tagYear: 1993, overrideYear: 1994 });
    expect(effectiveMetadata(r)).toMatchObject({ year: 1994, yearBasis: 'override' });
  });

  test('a placeholder year in the tag is no year, and the lookup is used instead', () => {
    const r = row({ tagYear: 1900, year: 1985, yearMusicbrainz: 1985 });
    expect(effectiveMetadata(r)).toMatchObject({ year: 1985, yearBasis: 'agreed' });
  });

  test('a video with no tag year still falls back to the lookup', () => {
    const r = row({ tagYear: null, year: 1985, yearMusicbrainz: null });
    expect(effectiveMetadata(r)).toMatchObject({ year: 1985, yearBasis: 'unconfirmed' });
  });

  test('genres come from the tags: every label counts', () => {
    expect(effectiveMetadata(row({ tagGenres: ['Pop', 'R&B'] })).buckets).toEqual(['pop']);
    expect(effectiveMetadata(row({ tagGenres: ['Pop', 'Dance'] })).buckets).toEqual([
      'pop',
      'electronic_dance',
    ]);
  });

  test('tagged genres place a song the catalogue never found', () => {
    const r = row({ status: 'unmatched', tagGenres: ['Alternative'] });
    expect(effectiveMetadata(r).buckets).toEqual(['indie_alt']);
  });

  test('tagged genres win over the catalogue votes', () => {
    const r = row({ genres: [{ genre: 'Country', votes: 5 }], tagGenres: ['Rock'] });
    expect(effectiveMetadata(r).buckets).toEqual(['rock']);
  });

  test('genres set by hand win over the tags', () => {
    const r = row({ overrideGenres: ['country'], tagGenres: ['Rock'] });
    expect(effectiveMetadata(r)).toMatchObject({ buckets: ['country'], bucketsFromOverride: true });
  });

  test('tags with no genre leave the catalogue to decide', () => {
    const r = row({ genres: [{ genre: 'Rock', votes: 4 }], tagGenres: null });
    expect(effectiveMetadata(r).buckets).toEqual(['rock']);
  });
});
