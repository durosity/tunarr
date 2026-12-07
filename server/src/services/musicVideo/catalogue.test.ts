import { describe, expect, test } from 'vitest';
import {
  assessCatalogueResults,
  estimateYear,
  isChristmasByGenre,
  matchCatalogueResults,
  voteGenres,
  type CatalogueResult,
} from './catalogue.ts';

describe('estimateYear', () => {
  // Years are the release years of the real iTunes results for each song.
  // truth is when the song actually came out.
  test.each([
    ['In Da Club', 2003, [2003, 2003, 2003, 2003, 2006, 2011, 2011]],
    ['The Scientist', 2002, [2002, 2002, 2002, 2002, 2018]],
    ['Loser', 1993, [1993, 1993, 1993, 1994, 2021]],
    // One stray early entry each: the earliest year alone would be wrong.
    ['Billie Jean', 1982, [1966, ...Array(15).fill(1982), 2012]],
    ['Like a Prayer', 1989, [1985, ...Array(15).fill(1989), 2005, 2013, 2017, 2021]],
    [
      'Cherish',
      1984,
      [1969, 1984, 1984, 1984, 1984, 1984, 1984, 1984, 1986, 1986, 1988, 1994, 1994, 1994, 1994, 1994, 1994, 1994, 1994, 1996, 1996, 1998, 2004, 2004, 2004, 2004, 2006],
    ],
  ])('%s -> %i', (_song, expected, years) => {
    expect(estimateYear(years as number[])).toBe(expected);
  });

  test('five stray early entries cannot beat a real original with more behind it', () => {
    // Ring of Fire: 5 results say 1947, 17 say 1963, the rest are reissues.
    const years = [
      ...Array(5).fill(1947),
      ...Array(17).fill(1963),
      1969, 1983, 1991, 2005, 2006, 2007, 2007, 2009, 2009, 2011, 2011, 2020, 2020, 2021, 2023, 2025,
    ];
    expect(estimateYear(years)).toBe(1963);
  });

  test('with only one or two results it falls back to the earliest', () => {
    expect(estimateYear([1999])).toBe(1999);
    expect(estimateYear([2004, 1996])).toBe(1996);
  });

  test('is null when there is nothing', () => {
    expect(estimateYear([])).toBeNull();
  });
});

describe('matchCatalogueResults', () => {
  const r = (artistName: string, trackName: string): CatalogueResult => ({
    artistName,
    trackName,
    releaseDate: '1985-01-01T08:00:00Z',
    primaryGenreName: 'Pop',
  });

  test('matches despite "&"/"and", case and bracketed remarks', () => {
    const results = [
      r('Kool & the Gang', 'Cherish'),
      r('Kool and The Gang', 'Cherish (Remastered)'),
    ];
    expect(matchCatalogueResults(results, 'Kool & The Gang', 'Cherish')).toHaveLength(2);
  });

  test('drops other songs and other artists', () => {
    const results = [
      r('Kool & the Gang', 'Cherish'),
      r('Kool & the Gang', 'Celebration'),
      r('The Association', 'Cherish'),
      r('A Tribute Band', 'Cherish'),
    ];
    expect(matchCatalogueResults(results, 'Kool & The Gang', 'Cherish')).toEqual([
      results[0],
    ]);
  });

  test('refuses to match on a title too short to mean anything', () => {
    expect(matchCatalogueResults([r('Artist', 'A')], 'Artist', 'A')).toEqual([]);
  });

  test('ignores results missing a name', () => {
    expect(
      matchCatalogueResults([{ trackName: 'Cherish' }, { artistName: 'X' }], 'X', 'Cherish'),
    ).toEqual([]);
  });
});

describe('voteGenres', () => {
  test('counts genres by votes, ties by name', () => {
    const matches = ['Rock', 'Alternative', 'Rock', 'Grunge', 'Alternative', 'Rock'].map(
      (g) => ({ primaryGenreName: g }),
    );
    expect(voteGenres(matches)).toEqual([
      { genre: 'Rock', votes: 3 },
      { genre: 'Alternative', votes: 2 },
      { genre: 'Grunge', votes: 1 },
    ]);
  });

  test('skips results with no genre', () => {
    expect(voteGenres([{ primaryGenreName: 'Pop' }, {}, { primaryGenreName: ' ' }])).toEqual([
      { genre: 'Pop', votes: 1 },
    ]);
  });
});

describe('isChristmasByGenre', () => {
  test('a song whose releases are mostly Christmas is', () => {
    expect(
      isChristmasByGenre([
        { genre: 'Christmas', votes: 10 },
        { genre: 'Pop', votes: 4 },
      ]),
    ).toBe(true);
  });

  test('one mislabelled release among many is not', () => {
    expect(
      isChristmasByGenre([
        { genre: 'Pop', votes: 24 },
        { genre: 'Holiday', votes: 1 },
      ]),
    ).toBe(false);
  });

  test('no votes is not', () => {
    expect(isChristmasByGenre([])).toBe(false);
  });
});

describe('assessCatalogueResults', () => {
  test('a song with no matching results is unmatched', () => {
    const verdict = assessCatalogueResults(
      [{ artistName: 'Someone Else', trackName: 'Another Song', releaseDate: '2001-01-01' }],
      'Beck',
      'Loser',
    );
    expect(verdict).toEqual({
      status: 'unmatched',
      year: null,
      genres: [],
      matchCount: 0,
      christmas: false,
    });
  });

  test('a song with matches gets a year, genres and a count', () => {
    const rows: CatalogueResult[] = [
      ['1993-01-01', 'Alternative'],
      ['1993-06-01', 'Alternative'],
      ['1993-09-01', 'Pop'],
      ['1994-01-01', 'Alternative'],
      ['2021-05-01', 'Alternative'],
    ].map(([releaseDate, primaryGenreName]) => ({
      artistName: 'Beck',
      trackName: 'Loser',
      releaseDate,
      primaryGenreName,
    }));

    const verdict = assessCatalogueResults(rows, 'Beck', 'Loser');

    expect(verdict.status).toBe('matched');
    expect(verdict.year).toBe(1993);
    expect(verdict.matchCount).toBe(5);
    expect(verdict.genres).toEqual([
      { genre: 'Alternative', votes: 4 },
      { genre: 'Pop', votes: 1 },
    ]);
    expect(verdict.christmas).toBe(false);
  });

  test('flags a Christmas song from its genre', () => {
    const rows: CatalogueResult[] = Array(6).fill({
      artistName: 'Wizzard',
      trackName: 'I Wish It Could Be Christmas Everyday',
      releaseDate: '1973-11-01',
      primaryGenreName: 'Christmas',
    });
    expect(
      assessCatalogueResults(rows, 'Wizzard', 'I Wish It Could Be Christmas Everyday')
        .christmas,
    ).toBe(true);
  });
});
