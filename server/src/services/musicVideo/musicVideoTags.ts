/**
 * Reading what a music video file says about itself.
 *
 * The videos carry proper tags (title, artist, genres, year, whether it is a
 * live recording), written when they were converted and tidied. Those are the
 * best source there is, far better than guessing from the file name and asking
 * a catalogue, so they are read directly from the file. Plex cannot supply
 * them: these are "other videos" in Plex, which knows file names and nothing
 * else.
 */
import { execFile } from 'node:child_process';
import { EARLIEST_PLAUSIBLE_YEAR } from './effective.ts';

export interface FileTags {
  artist: string | null;
  title: string | null;
  album: string | null;
  /** One entry per genre: "Pop; R&B" is ["Pop", "R&B"]. */
  genres: string[];
  /** The tag's year, else the year in the file name. */
  year: number | null;
  /** Where `year` came from, for reports. */
  yearFrom: 'tag' | 'name' | null;
  live: boolean | null;
}

const clean = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t === '' ? null : t;
};

/**
 * "Pop; R&B" -> ["Pop", "R&B"]. Genres are separated by semicolons. A label
 * may itself hold other punctuation ("Rock & Roll", "R&B"), so nothing else
 * splits. Repeats (in any case) are dropped.
 */
export function parseGenreTag(value: unknown): string[] {
  const text = clean(value);
  if (!text) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(';')) {
    const label = part.replace(/\s+/g, ' ').trim();
    if (label !== '' && !seen.has(label.toLowerCase())) {
      seen.add(label.toLowerCase());
      out.push(label);
    }
  }
  return out;
}

/**
 * A year from a date tag. Most are a bare year ("1997"); some are a full
 * date ("2002:05:13 00:00:00", "2002-05-13"). Anything that doesn't start
 * with a plausible year is no year.
 */
export function parseYearTag(value: unknown): number | null {
  const text = clean(value);
  const match = text?.match(/^(\d{4})(?!\d)/);
  if (!match) return null;
  return plausibleYear(Number(match[1]));
}

function plausibleYear(year: number): number | null {
  const latest = new Date().getFullYear() + 1;
  return year >= EARLIEST_PLAUSIBLE_YEAR && year <= latest ? year : null;
}

/**
 * The year in a name like "Artist - Title - 1997.mp4" (optionally followed by
 * " (DUPLICATE)", " (DUPLICATE2)"...), or null if it doesn't end that way.
 */
export function yearFromFileName(fileNameOrPath: string): number | null {
  const base = fileNameOrPath.split(/[\\/]/).pop() ?? fileNameOrPath;
  const stem = base.replace(/\.[A-Za-z0-9]{2,4}$/, '');
  const match = stem.match(/ - (\d{4})(?: \(DUPLICATE\d*\))?$/);
  return match ? plausibleYear(Number(match[1])) : null;
}

/** What ffprobe's `format.tags` says, whatever case it spells the names in. */
export function tagsFromFormatTags(
  formatTags: Record<string, unknown> | undefined,
  path: string,
): FileTags {
  const tags: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(formatTags ?? {})) {
    tags[k.toLowerCase()] = v;
  }
  const tagYear = parseYearTag(tags['date'] ?? tags['year']);
  const nameYear = yearFromFileName(path);
  const live = clean(tags['is_live']);
  return {
    artist: clean(tags['artist']),
    title: clean(tags['title']),
    album: clean(tags['album']),
    genres: parseGenreTag(tags['genre']),
    year: tagYear ?? nameYear,
    yearFrom: tagYear !== null ? 'tag' : nameYear !== null ? 'name' : null,
    live: live === null ? null : live === '1' || live.toLowerCase() === 'true',
  };
}

/** Runs ffprobe and returns its output. Replaceable so tests need no files. */
export type ProbeRunner = (
  ffprobePath: string,
  filePath: string,
) => Promise<string>;

export const runFfprobe: ProbeRunner = (ffprobePath, filePath) =>
  new Promise((resolve, reject) => {
    execFile(
      ffprobePath,
      ['-v', 'error', '-show_entries', 'format_tags', '-of', 'json', filePath],
      { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });

/**
 * The tags of one file. Rejects if ffprobe cannot read it (so the caller can
 * tell "unreadable, try again later" from "readable, with no tags").
 */
export async function readFileTags(
  filePath: string,
  ffprobePath: string,
  run: ProbeRunner = runFfprobe,
): Promise<FileTags> {
  const out = await run(ffprobePath, filePath);
  const parsed = JSON.parse(out || '{}') as {
    format?: { tags?: Record<string, unknown> };
  };
  return tagsFromFormatTags(parsed.format?.tags, filePath);
}
