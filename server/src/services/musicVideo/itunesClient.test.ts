import { describe, expect, test } from 'vitest';
import { CatalogueUnavailableError, ItunesClient } from './itunesClient.ts';

/** A clock that only moves when the client sleeps, so nothing really waits. */
function fakeTime() {
  let now = 1_000_000;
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

const ok = (results: object[]) =>
  new Response(JSON.stringify({ resultCount: results.length, results }), {
    status: 200,
  });

describe('ItunesClient', () => {
  test('returns the results and asks for songs by artist and title', async () => {
    const time = fakeTime();
    const urls: string[] = [];
    const client = new ItunesClient({
      ...time,
      fetchFn: async (url) => {
        urls.push(String(url));
        return ok([{ artistName: 'Beck', trackName: 'Loser' }]);
      },
    });

    const results = await client.searchSongs('Beck', 'Loser');

    expect(results).toEqual([{ artistName: 'Beck', trackName: 'Loser' }]);
    const url = new URL(urls[0]!);
    expect(url.hostname).toBe('itunes.apple.com');
    expect(url.searchParams.get('term')).toBe('Beck Loser');
    expect(url.searchParams.get('entity')).toBe('song');
  });

  test('spaces requests out to stay within the rate limit', async () => {
    const time = fakeTime();
    const client = new ItunesClient({
      ...time,
      minIntervalMs: 3_500,
      fetchFn: async () => ok([]),
    });

    await client.searchSongs('A', 'One');
    await client.searchSongs('B', 'Two');
    await client.searchSongs('C', 'Three');

    // The first goes straight out; each later one waits out the gap.
    expect(time.sleeps).toEqual([3_500, 3_500]);
  });

  test('waits and retries when rate limited, then succeeds', async () => {
    const time = fakeTime();
    let calls = 0;
    const client = new ItunesClient({
      ...time,
      minIntervalMs: 0,
      fetchFn: async () =>
        ++calls < 3 ? new Response('slow down', { status: 403 }) : ok([{ trackName: 'x' }]),
    });

    await expect(client.searchSongs('A', 'B')).resolves.toEqual([{ trackName: 'x' }]);
    expect(calls).toBe(3);
    // Backing off a little longer each time.
    expect(time.sleeps.filter((s) => s >= 8_000)).toEqual([8_000, 16_000]);
  });

  test('gives up with a distinct error rather than pretending there were no results', async () => {
    const time = fakeTime();
    const client = new ItunesClient({
      ...time,
      minIntervalMs: 0,
      maxAttempts: 3,
      fetchFn: async () => new Response('no', { status: 503 }),
    });

    await expect(client.searchSongs('A', 'B')).rejects.toBeInstanceOf(
      CatalogueUnavailableError,
    );
  });

  test('does not keep retrying an error that will not get better', async () => {
    const time = fakeTime();
    let calls = 0;
    const client = new ItunesClient({
      ...time,
      minIntervalMs: 0,
      fetchFn: async () => {
        calls++;
        return new Response('nope', { status: 400 });
      },
    });

    await expect(client.searchSongs('A', 'B')).rejects.toBeInstanceOf(
      CatalogueUnavailableError,
    );
    expect(calls).toBe(1);
  });

  test('retries a network failure', async () => {
    const time = fakeTime();
    let calls = 0;
    const client = new ItunesClient({
      ...time,
      minIntervalMs: 0,
      fetchFn: async () => {
        if (++calls === 1) throw new TypeError('fetch failed');
        return ok([]);
      },
    });

    await expect(client.searchSongs('A', 'B')).resolves.toEqual([]);
    expect(calls).toBe(2);
  });

  test('a response with no results key is just no results', async () => {
    const client = new ItunesClient({
      ...fakeTime(),
      minIntervalMs: 0,
      fetchFn: async () => new Response('{}', { status: 200 }),
    });

    await expect(client.searchSongs('A', 'B')).resolves.toEqual([]);
  });
});
