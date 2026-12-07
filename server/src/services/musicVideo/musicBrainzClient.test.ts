import { describe, expect, test } from 'vitest';
import { CatalogueUnavailableError } from './itunesClient.ts';
import { luceneQuote, MusicBrainzClient } from './musicBrainzClient.ts';

function fakeTime() {
  let now = 5_000_000;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => now,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      now += ms;
    },
  };
}

const json = (body: object, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe('luceneQuote', () => {
  test('wraps in quotes and escapes what would end or alter the phrase', () => {
    expect(luceneQuote('Beck')).toBe('"Beck"');
    expect(luceneQuote('The "Boss"')).toBe('"The \\"Boss\\""');
    expect(luceneQuote('AC\\DC')).toBe('"AC\\\\DC"');
  });
});

describe('MusicBrainzClient', () => {
  test('returns recordings as results, dropping loose matches by its own score', async () => {
    const client = new MusicBrainzClient({
      ...fakeTime(),
      fetchFn: async () =>
        json({
          recordings: [
            { title: 'Loser', score: 100, 'first-release-date': '1993-03-23', 'artist-credit': [{ name: 'Beck' }] },
            { title: 'Loser', score: 92, 'first-release-date': '1994', 'artist-credit': [{ name: 'Beck' }] },
            { title: 'Loser (cover)', score: 60, 'first-release-date': '2001', 'artist-credit': [{ name: 'Someone' }] },
            { title: 'Duet', score: 100, 'first-release-date': '2000-01', 'artist-credit': [{ name: 'A' }, { name: 'B' }] },
          ],
        }),
    });

    const results = await client.searchRecordings('Beck', 'Loser');

    expect(results).toEqual([
      { artistName: 'Beck', trackName: 'Loser', releaseDate: '1993-03-23' },
      { artistName: 'Beck', trackName: 'Loser', releaseDate: '1994' },
      { artistName: 'A B', trackName: 'Duet', releaseDate: '2000-01' },
    ]);
  });

  test('asks for the artist and recording as quoted phrases, and says who is asking', async () => {
    let seenUrl = '';
    let seenHeaders: Record<string, string> = {};
    const client = new MusicBrainzClient({
      ...fakeTime(),
      fetchFn: async (url, init) => {
        seenUrl = String(url);
        seenHeaders = (init?.headers ?? {}) as Record<string, string>;
        return json({ recordings: [] });
      },
    });

    await client.searchRecordings('Guns N" Roses', 'Paradise City');

    const url = new URL(seenUrl);
    expect(url.hostname).toBe('musicbrainz.org');
    expect(url.searchParams.get('query')).toBe(
      'artist:"Guns N\\" Roses" AND recording:"Paradise City"',
    );
    expect(url.searchParams.get('fmt')).toBe('json');
    // MusicBrainz requires a User-Agent that identifies the application.
    expect(seenHeaders['User-Agent']).toMatch(/Tunarr.*github\.com/);
  });

  test('spaces requests out', async () => {
    const time = fakeTime();
    const client = new MusicBrainzClient({
      ...time,
      minIntervalMs: 1_600,
      fetchFn: async () => json({ recordings: [] }),
    });

    await client.searchRecordings('A', 'One');
    await client.searchRecordings('B', 'Two');

    expect(time.sleeps).toEqual([1_600]);
  });

  test('waits and retries when it is overloaded, backing off', async () => {
    const time = fakeTime();
    let calls = 0;
    const client = new MusicBrainzClient({
      ...time,
      minIntervalMs: 0,
      fetchFn: async () => (++calls < 3 ? new Response('busy', { status: 503 }) : json({ recordings: [] })),
    });

    await expect(client.searchRecordings('A', 'B')).resolves.toEqual([]);
    expect(calls).toBe(3);
    expect(time.sleeps.filter((s) => s >= 4_000)).toEqual([4_000, 8_000]);
  });

  test('gives up with a distinct error, not an empty answer', async () => {
    const client = new MusicBrainzClient({
      ...fakeTime(),
      minIntervalMs: 0,
      maxAttempts: 2,
      fetchFn: async () => new Response('busy', { status: 503 }),
    });

    await expect(client.searchRecordings('A', 'B')).rejects.toBeInstanceOf(CatalogueUnavailableError);
  });

  test('does not retry an error that will not get better', async () => {
    let calls = 0;
    const client = new MusicBrainzClient({
      ...fakeTime(),
      minIntervalMs: 0,
      fetchFn: async () => {
        calls++;
        return new Response('bad', { status: 400 });
      },
    });

    await expect(client.searchRecordings('A', 'B')).rejects.toBeInstanceOf(CatalogueUnavailableError);
    expect(calls).toBe(1);
  });

  test('retries a network failure', async () => {
    let calls = 0;
    const client = new MusicBrainzClient({
      ...fakeTime(),
      minIntervalMs: 0,
      fetchFn: async () => {
        if (++calls === 1) throw new TypeError('fetch failed');
        return json({ recordings: [] });
      },
    });

    await expect(client.searchRecordings('A', 'B')).resolves.toEqual([]);
    expect(calls).toBe(2);
  });
});
