/**
 * MusicBrainz, the open music database, used as the independent second
 * opinion on a song's release year. It asks for no more than about one
 * request a second and for a User-Agent that says who is asking.
 */
import type { CatalogueResult } from './catalogue.ts';
import { CatalogueUnavailableError } from './itunesClient.ts';

export interface RecordingClient {
  searchRecordings(artist: string, title: string): Promise<CatalogueResult[]>;
}

export interface MusicBrainzClientOptions {
  fetchFn?: typeof fetch;
  minIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  maxAttempts?: number;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Escapes a value for use inside a quoted Lucene phrase. */
export function luceneQuote(value: string): string {
  return `"${value.replace(/[\\"]/g, '\\$&')}"`;
}

interface MbRecording {
  title?: string;
  score?: number;
  'first-release-date'?: string;
  'artist-credit'?: { name?: string }[];
}

export class MusicBrainzClient implements RecordingClient {
  readonly #fetch: typeof fetch;
  readonly #minIntervalMs: number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #now: () => number;
  readonly #maxAttempts: number;
  #lastRequestAt = 0;

  constructor(opts: MusicBrainzClientOptions = {}) {
    this.#fetch = opts.fetchFn ?? fetch;
    // Slower than the 1/second asked for: it still answered 503 at 1.2s.
    this.#minIntervalMs = opts.minIntervalMs ?? 1_600;
    this.#sleep = opts.sleep ?? defaultSleep;
    this.#now = opts.now ?? Date.now;
    this.#maxAttempts = opts.maxAttempts ?? 5;
  }

  async searchRecordings(
    artist: string,
    title: string,
  ): Promise<CatalogueResult[]> {
    const url =
      'https://musicbrainz.org/ws/2/recording?' +
      new URLSearchParams({
        query: `artist:${luceneQuote(artist)} AND recording:${luceneQuote(title)}`,
        fmt: 'json',
        limit: '40',
      }).toString();

    let lastProblem = 'no attempt made';
    for (let attempt = 0; attempt < this.#maxAttempts; attempt++) {
      await this.#waitForTurn();

      let res: Response;
      try {
        res = await this.#fetch(url, {
          headers: {
            'User-Agent':
              'TunarrMusicVideoMetadata/1.0 ( https://github.com/durosity/tunarr )',
            Accept: 'application/json',
          },
        });
      } catch (err) {
        lastProblem = `network error: ${err instanceof Error ? err.message : String(err)}`;
        await this.#sleep(5_000 * (attempt + 1));
        continue;
      }

      if (res.ok) {
        const body = (await res.json()) as { recordings?: MbRecording[] };
        return (body.recordings ?? [])
          // Its own relevance score: below this it's a loose text match.
          .filter((r) => (r.score ?? 0) >= 90 && r.title)
          .map((r) => ({
            artistName: (r['artist-credit'] ?? [])
              .map((c) => c.name ?? '')
              .join(' ')
              .trim(),
            trackName: r.title,
            releaseDate: r['first-release-date'],
          }));
      }

      lastProblem = `HTTP ${res.status}`;
      if (![429, 500, 502, 503, 504].includes(res.status)) {
        break;
      }
      await this.#sleep(4_000 * 2 ** attempt);
    }

    throw new CatalogueUnavailableError(
      `MusicBrainz search failed for "${artist} - ${title}": ${lastProblem}`,
    );
  }

  async #waitForTurn() {
    const wait = this.#lastRequestAt + this.#minIntervalMs - this.#now();
    if (wait > 0) {
      await this.#sleep(wait);
    }
    this.#lastRequestAt = this.#now();
  }
}
