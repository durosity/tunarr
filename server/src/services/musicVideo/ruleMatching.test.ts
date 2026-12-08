import { describe, expect, test } from 'vitest';
import {
  isMeaningfulMusicRule,
  matchesMusicRule,
  normalizeMusicRule,
  type MusicVideoCandidate,
} from './ruleMatching.ts';

const NORMAL = '/Volumes/Plex/Music Videos/Normal/';

const video = (
  name: string,
  meta?: Partial<NonNullable<MusicVideoCandidate['meta']>>,
  folder = NORMAL,
): MusicVideoCandidate => ({
  path: `${folder}${name}.mp4`,
  meta: meta
    ? {
        status: 'matched',
        year: null,
        // By default the second source agrees with the first, so a year
        // given here is a trusted one. Tests about disagreement override it.
        yearMusicbrainz: meta.year ?? null,
        musicbrainzCheckedAt: 1,
        genres: [],
        christmas: false,
        overrideYear: null,
        overrideGenres: null,
        overrideChristmas: null,
        ...meta,
      }
    : undefined,
});

const teenSpirit = video('Nirvana - Smells Like Teen Spirit', {
  year: 1991,
  genres: [
    { genre: 'Rock', votes: 14 },
    { genre: 'Alternative', votes: 8 },
  ],
});

describe('matchesMusicRule', () => {
  describe('decades', () => {
    test('match on the decade of the year', () => {
      expect(matchesMusicRule({ decades: [1990] }, teenSpirit)).toBe(true);
      expect(matchesMusicRule({ decades: [1980] }, teenSpirit)).toBe(false);
    });

    test('any of several decades will do', () => {
      expect(matchesMusicRule({ decades: [1980, 1990] }, teenSpirit)).toBe(true);
    });

    test('need a confident lookup', () => {
      expect(matchesMusicRule({ decades: [1990] }, video('A - B'))).toBe(false);
      expect(
        matchesMusicRule(
          { decades: [1990] },
          video('A - B', { status: 'unmatched', year: null }),
        ),
      ).toBe(false);
      expect(
        matchesMusicRule({ decades: [1990] }, video('A - B', { year: null })),
      ).toBe(false);
    });
  });

  describe('genres', () => {
    test('a song with two genres is on both genre channels', () => {
      expect(matchesMusicRule({ genres: ['rock'] }, teenSpirit)).toBe(true);
      expect(matchesMusicRule({ genres: ['indie_alt'] }, teenSpirit)).toBe(true);
      expect(matchesMusicRule({ genres: ['country'] }, teenSpirit)).toBe(false);
    });

    test('a channel for several genres takes any of them', () => {
      expect(
        matchesMusicRule({ genres: ['country', 'indie_alt'] }, teenSpirit),
      ).toBe(true);
    });

    test('a song with no genre we map is on no genre channel', () => {
      const rnb = video('Marvin Gaye - Whats Going On', {
        year: 1971,
        genres: [{ genre: 'R&B/Soul', votes: 22 }],
      });
      expect(matchesMusicRule({ genres: ['pop'] }, rnb)).toBe(false);
    });
  });

  test('decade AND genre must both hold', () => {
    expect(matchesMusicRule({ decades: [1990], genres: ['rock'] }, teenSpirit)).toBe(true);
    expect(matchesMusicRule({ decades: [1980], genres: ['rock'] }, teenSpirit)).toBe(false);
    expect(matchesMusicRule({ decades: [1990], genres: ['country'] }, teenSpirit)).toBe(false);
  });

  describe('a Mix channel (no decade or genre)', () => {
    const mix = { pathIncludes: [NORMAL] };

    test('takes everything under the path, looked up or not', () => {
      expect(matchesMusicRule(mix, teenSpirit)).toBe(true);
      expect(matchesMusicRule(mix, video('The Great Pretender (cover)'))).toBe(true);
      expect(
        matchesMusicRule(mix, video('A - B', { status: 'unmatched' })),
      ).toBe(true);
    });

    test('stays out of other folders', () => {
      expect(
        matchesMusicRule(mix, video('A - B', undefined, '/Volumes/Plex/Music Videos/Channels/')),
      ).toBe(false);
    });
  });

  describe('path filters', () => {
    test('pathIncludes needs one of them, case-insensitively', () => {
      expect(
        matchesMusicRule({ pathIncludes: ['/music videos/normal/'] }, teenSpirit),
      ).toBe(true);
      expect(matchesMusicRule({ pathIncludes: ['/Elsewhere/'] }, teenSpirit)).toBe(false);
    });

    test('pathExcludes rules out any of them', () => {
      const rule = { pathExcludes: ['/Channels/', '/Normal/'] };
      expect(matchesMusicRule(rule, teenSpirit)).toBe(false);
      expect(matchesMusicRule({ pathExcludes: ['/Channels/'] }, teenSpirit)).toBe(true);
    });
  });

  describe('Christmas never matches any rule', () => {
    const rules = [
      {},
      { pathIncludes: [NORMAL] },
      { decades: [1970] },
      { genres: ['pop' as const] },
      { decades: [1970], genres: ['pop' as const] },
    ];

    test('when the lookup says so', () => {
      const song = video('Wizzard - Wish It Could Be Xmas', {
        year: 1973,
        genres: [{ genre: 'Pop', votes: 5 }],
        christmas: true,
      });
      for (const rule of rules) {
        expect(matchesMusicRule(rule, song)).toBe(false);
      }
    });

    test('when only the name says so, even if never looked up', () => {
      const song = video('Bing Crosby - White Christmas');
      for (const rule of rules) {
        expect(matchesMusicRule(rule, song)).toBe(false);
      }
    });

    test('even sitting in the ordinary folder', () => {
      const song = video('Slade - Merry Xmas Everybody', {
        year: 1973,
        genres: [{ genre: 'Rock', votes: 9 }],
      });
      expect(matchesMusicRule({ decades: [1970], genres: ['rock'] }, song)).toBe(false);
    });
  });
});

describe('isMeaningfulMusicRule', () => {
  test.each([
    [{ decades: [1980] }, true],
    [{ genres: ['pop' as const] }, true],
    [{ pathIncludes: ['/Normal/'] }, true],
    [{}, false],
    [{ decades: [], genres: [], pathIncludes: [], pathExcludes: [] }, false],
    // Only exclusions would take every video there is.
    [{ pathExcludes: ['/Channels/'] }, false],
  ])('%j -> %s', (rule, expected) => {
    expect(isMeaningfulMusicRule(rule)).toBe(expected);
  });
});

describe('normalizeMusicRule', () => {
  test('leaves a request that did not mention a rule alone', () => {
    expect(normalizeMusicRule(undefined)).toBeUndefined();
  });

  test('keeps a real rule', () => {
    const rule = { decades: [1980], genres: ['rock' as const] };
    expect(normalizeMusicRule(rule)).toBe(rule);
  });

  test('treats an empty rule, as sent by a form for an ordinary channel, as no rule', () => {
    expect(
      normalizeMusicRule({ decades: [], genres: [], pathIncludes: [], pathExcludes: [] }),
    ).toBeNull();
  });
});

describe('matchesMusicRule with the two-source year check and hand corrections', () => {
  const NORMALF = '/Volumes/Plex/Music Videos/Normal/';
  const song = (over: Partial<NonNullable<MusicVideoCandidate['meta']>>) =>
    video('Kool & The Gang - Cherish', over);

  test('a year the two sources disagree on still places the video, by iTunes\'s year', () => {
    // iTunes had the 1984 original, MusicBrainz a 1993 reissue: unconfirmed,
    // but iTunes's year is the one used.
    const cherish = song({ year: 1984, yearMusicbrainz: 1993 });
    expect(matchesMusicRule({ decades: [1980] }, cherish)).toBe(true);
    expect(matchesMusicRule({ decades: [1990] }, cherish)).toBe(false);
  });

  test('and it is on genre channels and in the Mix too', () => {
    const cherish = song({
      year: 1984,
      yearMusicbrainz: 1993,
      genres: [{ genre: 'Pop', votes: 9 }],
    });
    expect(matchesMusicRule({ genres: ['pop'] }, cherish)).toBe(true);
    expect(matchesMusicRule({ pathIncludes: [NORMALF] }, cherish)).toBe(true);
  });

  test('a year not yet cross-checked is used', () => {
    expect(
      matchesMusicRule({ decades: [1990] }, song({ year: 1991, yearMusicbrainz: null, musicbrainzCheckedAt: null })),
    ).toBe(true);
  });

  test('a year MusicBrainz could not confirm is used', () => {
    expect(matchesMusicRule({ decades: [1990] }, song({ year: 1991, yearMusicbrainz: null }))).toBe(true);
  });

  test('a video with no iTunes year is on no decade channel', () => {
    expect(matchesMusicRule({ decades: [1990] }, song({ year: null, yearMusicbrainz: 1991 }))).toBe(false);
  });

  test('MusicBrainz\'s year alone never places a video', () => {
    // iTunes says 1984; MusicBrainz says 1993. The 1990s channel must not get it.
    expect(matchesMusicRule({ decades: [1990] }, song({ year: 1984, yearMusicbrainz: 1993 }))).toBe(false);
  });

  test('a hand-set year puts a disputed video in its decade', () => {
    const cherish = song({ year: 1984, yearMusicbrainz: 1993, overrideYear: 1985 });
    expect(matchesMusicRule({ decades: [1980] }, cherish)).toBe(true);
    expect(matchesMusicRule({ decades: [1990] }, cherish)).toBe(false);
  });

  test('a hand-set year works even for a video the lookup found nothing for', () => {
    const lost = video('Nobody - Unknown', {
      status: 'unmatched',
      year: null,
      overrideYear: 1977,
    });
    expect(matchesMusicRule({ decades: [1970] }, lost)).toBe(true);
  });

  test('hand-set genres decide the genre channels', () => {
    const rock = song({
      genres: [{ genre: 'Rock', votes: 9 }],
      overrideGenres: ['country'],
    });
    expect(matchesMusicRule({ genres: ['country'] }, rock)).toBe(true);
    expect(matchesMusicRule({ genres: ['rock'] }, rock)).toBe(false);
  });

  test('a song can be marked Christmas by hand', () => {
    expect(
      matchesMusicRule({ pathIncludes: [NORMALF] }, song({ overrideChristmas: true })),
    ).toBe(false);
  });

  test('a song can be marked NOT Christmas by hand, despite its name', () => {
    const notReally = video('Sleigh Ride Riddim - Dancehall Mix', {
      overrideChristmas: false,
    });
    expect(matchesMusicRule({ pathIncludes: [NORMALF] }, notReally)).toBe(true);
  });
});
