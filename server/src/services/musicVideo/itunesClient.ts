/**
 * The catalogue lookup: Apple's public iTunes search, which needs no account
 * or key. (Last.fm would have given better tags but its API now requires a
 * paid Pro subscription.) It allows roughly 20 requests a minute, so calls
 * are spaced out; a first pass over a large library is slow but only ever
 * needs doing once per video.
 */
import type { CatalogueResult } from './catalogue.ts';

/**
 * The catalogue could not be reached or kept refusing us. Distinct from "it
 * has nothing for this song": that is a result, this is a failure, and
 * treating one as the other would mark songs unmatched because of an outage.
 */
export class CatalogueUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'CatalogueUnavailableError';
  }
}

export interface CatalogueClient {
  searchSongs(artist: string, title: string): Promise<CatalogueResult[]>;
}

export interface ItunesClientOptions {
  fetchFn?: typeof fetch;
  /** Minimum gap between the starts of two requests. */
  minIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Storefront to search; changes which releases and prices come back. */
  country?: string;
  maxAttempts?: number;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export class ItunesClient implements CatalogueClient {
  readonly #fetch: typeof fetch;
  readonly #minIntervalMs: number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #now: () => number;
  readonly #country: string;
  readonly #maxAttempts: number;
  #lastRequestAt = 0;

  constructor(opts: ItunesClientOptions = {}) {
    this.#fetch = opts.fetchFn ?? fetch;
    this.#minIntervalMs = opts.minIntervalMs ?? 3_500;
    this.#sleep = opts.sleep ?? defaultSleep;
    this.#now = opts.now ?? Date.now;
    this.#country = opts.country ?? 'GB';
    this.#maxAttempts = opts.maxAttempts ?? 5;
  }

  async searchSongs(artist: string, title: string): Promise<CatalogueResult[]> {
    const url =
      'https://itunes.apple.com/search?' +
      new URLSearchParams({
        term: `${artist} ${title}`,
        entity: 'song',
        limit: '50',
        country: this.#country,
      }).toString();

    let lastProblem = 'no attempt made';
    for (let attempt = 0; attempt < this.#maxAttempts; attempt++) {
      await this.#waitForTurn();

      let res: Response;
      try {
        res = await this.#fetch(url, {
          headers: { 'User-Agent': 'Tunarr-music-video-metadata' },
        });
      } catch (err) {
        lastProblem = `network error: ${err instanceof Error ? err.message : String(err)}`;
        await this.#sleep(5_000 * (attempt + 1));
        continue;
      }

      if (res.ok) {
        const body = (await res.json()) as { results?: CatalogueResult[] };
        return body.results ?? [];
      }

      lastProblem = `HTTP ${res.status}`;
      // Rate limiting (and the occasional 5xx) is worth waiting out; anything
      // else will not get better by asking again.
      if (![403, 429, 500, 502, 503, 504].includes(res.status)) {
        break;
      }
      await this.#sleep(8_000 * (attempt + 1));
    }

    throw new CatalogueUnavailableError(
      `iTunes search failed for "${artist} - ${title}": ${lastProblem}`,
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
