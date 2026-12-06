import { describe, expect, test } from 'vitest';
import { splitArtistTrackTitle } from './index.js';

describe('splitArtistTrackTitle', () => {
  test('splits a plain "Artist - Track" title', () => {
    expect(splitArtistTrackTitle('Phil Collins - True colours')).toEqual({
      artist: 'Phil Collins',
      track: 'True colours',
    });
  });

  test('only splits on the FIRST " - ", keeping a hyphenated track title intact', () => {
    // Real example confirmed against a live Plex library.
    expect(
      splitArtistTrackTitle(
        'Ace Of Base - (Live glimpse - Chile 1994) All That She Wants',
      ),
    ).toEqual({
      artist: 'Ace Of Base',
      track: '(Live glimpse - Chile 1994) All That She Wants',
    });
  });

  test('returns null when there is no " - " separator', () => {
    // Real example confirmed against a live Plex library -- no artist
    // prefix at all, nothing reliable to split on.
    expect(
      splitArtistTrackTitle('The Great Pretender (cover by David Nillson)'),
    ).toBeNull();
  });

  test('returns null when the artist or track half would be empty', () => {
    expect(splitArtistTrackTitle(' - Track Only')).toBeNull();
    expect(splitArtistTrackTitle('Artist Only - ')).toBeNull();
  });

  test('trims surrounding whitespace from both halves', () => {
    expect(splitArtistTrackTitle('Artist   -   Track')).toEqual({
      artist: 'Artist',
      track: 'Track',
    });
  });
});
