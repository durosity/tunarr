import { describe, expect, test } from 'vitest';
import { bucketsForLabels, bucketsForVotes, decadeOf } from './genreBuckets.ts';

const votes = (...pairs: [string, number][]) =>
  pairs.map(([genre, n]) => ({ genre, votes: n }));

describe('bucketsForVotes', () => {
  // The vote counts are what iTunes really returned for each song.
  test('Smells Like Teen Spirit is both Rock and Indie/Alt', () => {
    expect(
      bucketsForVotes(votes(['Rock', 14], ['Alternative', 8], ['Grunge', 1])),
    ).toEqual(['rock', 'indie_alt']);
  });

  test('Cotton Eye Joe is Dance and Pop, and a single Country release does not make it Country', () => {
    expect(
      bucketsForVotes(votes(['Dance', 10], ['Pop', 3], ['Country', 1])),
    ).toEqual(['pop', 'electronic_dance']);
  });

  test("Mr. Brightside is Rock and Indie/Alt but not Pop (3 of 21 is under 15%)", () => {
    expect(
      bucketsForVotes(votes(['Alternative', 9], ['Rock', 9], ['Pop', 3])),
    ).toEqual(['rock', 'indie_alt']);
  });

  test('two stray Rock releases do not file Johnny Cash under Rock', () => {
    expect(
      bucketsForVotes(votes(['Country', 32], ['Pop', 4], ['Rock', 2], ['Soundtrack', 1])),
    ).toEqual(['country']);
  });

  test('Wonderwall is Indie/Alt only', () => {
    expect(
      bucketsForVotes(
        votes(['Indie Rock', 8], ['Adult Alternative', 2], ['Soundtrack', 1]),
      ),
    ).toEqual(['indie_alt']);
  });

  test('a song only in genres we have no channel for belongs to none', () => {
    expect(
      bucketsForVotes(votes(['R&B/Soul', 22], ['Pop', 3], ['Soul', 3])),
    ).toEqual([]);
  });

  test('"Pop/Rock" counts for both', () => {
    expect(bucketsForVotes(votes(['Pop/Rock', 5]))).toEqual(['pop', 'rock']);
  });

  test('a single release is enough when it is all there is', () => {
    expect(bucketsForVotes(votes(['Pop', 1]))).toEqual(['pop']);
  });

  test('labels are matched ignoring case', () => {
    expect(bucketsForVotes(votes(['ROCK', 3]))).toEqual(['rock']);
  });

  test('no votes, no genres', () => {
    expect(bucketsForVotes([])).toEqual([]);
  });
});

describe('decadeOf', () => {
  test.each([
    [1987, 1980],
    [1980, 1980],
    [1999, 1990],
    [2000, 2000],
    [2013, 2010],
  ])('%i -> %i', (year, decade) => {
    expect(decadeOf(year)).toBe(decade);
  });
});

describe('bucketsForLabels (the genres in a file\'s own tags)', () => {
  test('each label counts, and a song is on every channel any of them maps to', () => {
    expect(bucketsForLabels(['Pop', 'R&B'])).toEqual(['pop']);
    expect(bucketsForLabels(['Pop', 'Rock'])).toEqual(['pop', 'rock']);
    expect(bucketsForLabels(['Dance', 'Pop'])).toEqual(['pop', 'electronic_dance']);
  });

  test('your labels reach the channels they should', () => {
    expect(bucketsForLabels(['Alternative'])).toEqual(['indie_alt']);
    expect(bucketsForLabels(['Indie Rock'])).toEqual(['indie_alt']);
    expect(bucketsForLabels(['Indie Pop'])).toEqual(['indie_alt']);
    expect(bucketsForLabels(['Hard Rock'])).toEqual(['rock']);
    expect(bucketsForLabels(['Metal'])).toEqual(['rock']);
    expect(bucketsForLabels(['Electronic'])).toEqual(['electronic_dance']);
    expect(bucketsForLabels(['House'])).toEqual(['electronic_dance']);
    expect(bucketsForLabels(['Country'])).toEqual(['country']);
  });

  test('labels with no channel add nothing', () => {
    expect(bucketsForLabels(['R&B', 'Hip-Hop', 'Soul', 'Classical'])).toEqual([]);
    expect(bucketsForLabels([])).toEqual([]);
  });

  test('case and spacing do not matter', () => {
    expect(bucketsForLabels([' pop ', 'ROCK'])).toEqual(['pop', 'rock']);
  });
});
