/**
 * Turning a catalogue search's raw results into a year and genres.
 *
 * One song appears in a catalogue many times: the original album, greatest
 * hits, remasters, covers, wrong-dated compilation entries. So no single
 * result is trusted. The year is the earliest one that several results
 * agree on, and genres are what the matching results vote for. Both rules
 * come from trying them on songs with known years, where taking the first or
 * earliest result outright was badly wrong (Billie Jean "1966", Ring of Fire
 * "1947" -- one stray entry each).
 */
import type { GenreVote } from '../../db/schema/MusicVideoMetadata.ts';

export interface CatalogueResult {
  artistName?: string;
  trackName?: string;
  /** ISO date of the release this result belongs to. */
  releaseDate?: string;
  primaryGenreName?: string;
}

/** Lower-case letters and digits only, ignoring any bracketed remarks. */
export function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/\s*[(\[].*?[)\]]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/** The results that really are this song by this artist. */
export function matchCatalogueResults(
  results: readonly CatalogueResult[],
  artist: string,
  title: string,
): CatalogueResult[] {
  const wantTitle = normalizeForMatch(title);
  const wantArtist = normalizeForMatch(artist);
  if (wantTitle.length < 2 || wantArtist.length < 2) {
    return [];
  }

  return results.filter((r) => {
    if (!r.trackName || !r.artistName) return false;
    if (normalizeForMatch(r.trackName) !== wantTitle) return false;
    const gotArtist = normalizeForMatch(r.artistName);
    // "Kool & The Gang" vs "Kool and the Gang", "Rednex" vs "RedNex": allow
    // one to contain the other rather than demand identical credits.
    return gotArtist.includes(wantArtist) || wantArtist.includes(gotArtist);
  });
}

/**
 * The earliest year that enough results agree on: at least two of them (or
 * 15% of all, if that's more) within a year of it. A lone early outlier then
 * can't win, but a real original release that several editions repeat can.
 * Falls back to the earliest year when nothing has that backing, which is
 * the best available for a song with only a result or two.
 */
export function estimateYear(years: readonly number[]): number | null {
  if (years.length === 0) {
    return null;
  }
  const needed = Math.max(2, Math.round(0.15 * years.length));
  const sorted = [...new Set(years)].sort((a, b) => a - b);
  for (const year of sorted) {
    if (years.filter((y) => Math.abs(y - year) <= 1).length >= needed) {
      return year;
    }
  }
  return Math.min(...years);
}

/** How many matching results carried each genre label, most votes first. */
export function voteGenres(matches: readonly CatalogueResult[]): GenreVote[] {
  const counts = new Map<string, number>();
  for (const m of matches) {
    const genre = m.primaryGenreName?.trim();
    if (genre) {
      counts.set(genre, (counts.get(genre) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([genre, votes]) => ({ genre, votes }))
    .sort((a, b) => b.votes - a.votes || a.genre.localeCompare(b.genre));
}

const CHRISTMAS_GENRES = new Set(['christmas', 'holiday', 'xmas']);

/**
 * Whether the catalogue files this song under Christmas. A real Christmas
 * song's releases are mostly labelled so; a share rather than any single
 * vote, so one mislabelled entry can't take a song off every other channel.
 */
export function isChristmasByGenre(votes: readonly GenreVote[]): boolean {
  const total = votes.reduce((sum, v) => sum + v.votes, 0);
  if (total === 0) {
    return false;
  }
  const christmas = votes
    .filter((v) => CHRISTMAS_GENRES.has(v.genre.toLowerCase()))
    .reduce((sum, v) => sum + v.votes, 0);
  return christmas / total >= 0.25;
}

export interface CatalogueVerdict {
  status: 'matched' | 'unmatched';
  year: number | null;
  genres: GenreVote[];
  matchCount: number;
  christmas: boolean;
}

/** Everything we keep from one song's search results. */
export function assessCatalogueResults(
  results: readonly CatalogueResult[],
  artist: string,
  title: string,
): CatalogueVerdict {
  const matches = matchCatalogueResults(results, artist, title);
  if (matches.length === 0) {
    return {
      status: 'unmatched',
      year: null,
      genres: [],
      matchCount: 0,
      christmas: false,
    };
  }

  const years = matches
    .map((m) => (m.releaseDate ? Number.parseInt(m.releaseDate.slice(0, 4), 10) : NaN))
    .filter((y) => Number.isFinite(y));
  const genres = voteGenres(matches);

  return {
    status: 'matched',
    year: estimateYear(years),
    genres,
    matchCount: matches.length,
    christmas: isChristmasByGenre(genres),
  };
}
