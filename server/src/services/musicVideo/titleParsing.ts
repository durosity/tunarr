/**
 * Working out what a music video file is from its name alone.
 *
 * Plex has nothing better for these (they're "personal media" with no
 * artist/title fields) and the files' own tags are upload-site leftovers, so
 * the file name -- "Artist - Title (Official Video).mp4" -- is the only
 * source, and it needs cleaning before it's any use as a search term.
 */

/** Anything in these brackets is decoration, not part of the song's name. */
const JUNK =
  /official|video|lyric|\bhd\b|\bhq\b|remaster|\blive\b|audio|version|clip|\bbbc\b|top of the pops|\btotp\b|\bmv\b|\buhd\b|\b4k\b|\d{3,4}k\b|\bac3\b|\bdemo\b/i;

const BRACKET_GROUP = /\s*[(\[][^)\]]*[)\]]\s*/g;

/** The path's final component, whichever slash it uses. */
function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function stripExtension(name: string): string {
  return name.replace(/\.(mp4|mkv|avi|mov|m4v|webm|ts)$/i, '');
}

/**
 * Identity for a music video that survives a Plex re-match: the file name
 * without its extension, normalized so trivial differences (case, repeated
 * spaces, unicode forms) don't create two identities for one file. A
 * program's id changes on a re-match; the file doesn't.
 */
export function musicVideoFileKey(path: string): string {
  return stripExtension(baseName(path))
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function stripJunkBrackets(s: string): string {
  return s.replace(BRACKET_GROUP, (group) =>
    JUNK.test(group) || /^\s*[(\[]\s*\d{4}\s*[)\]]\s*$/.test(group) ? ' ' : group,
  );
}

function stripTrailingNoise(s: string): string {
  let prev: string;
  let out = s;
  do {
    prev = out;
    out = out
      .replace(/\s+(?:\d{3,4}k\s*)?(?:ac3|aac|hd|hq|lyrics?)\s*$/i, '')
      .trim();
  } while (out !== prev);
  return out;
}

export interface ParsedMusicVideo {
  artist: string;
  title: string;
}

/**
 * Splits "Artist - Title (junk)" into its parts, or null when there is no
 * " - " to split on (e.g. "The Great Pretender (cover by David Nillson)"),
 * since guessing which words are the artist would only produce bad matches.
 *
 * Only the first " - " separates artist from title. Anything after a second
 * one is taken to be where it came from ("- Top Of The Pops - May 1998"),
 * not part of the song's name.
 */
export function parseArtistTitle(fileNameOrPath: string): ParsedMusicVideo | null {
  const stem = stripExtension(baseName(fileNameOrPath)).trim();
  const split = stem.indexOf(' - ');
  if (split === -1) {
    return null;
  }

  let artist = stem.slice(0, split);
  // Decorative brackets go first: one can contain a " - " of its own
  // ("(Live glimpse - Chile 1994)"), which must not be taken for the start of
  // the "where it came from" tail below.
  let title = stripJunkBrackets(stem.slice(split + 3));

  const second = title.indexOf(' - ');
  if (second !== -1) {
    title = title.slice(0, second);
  }

  // Brackets in an artist name are never part of it ("Fleetwood Mac (revival)").
  artist = artist.replace(BRACKET_GROUP, ' ').replace(/\s+/g, ' ').trim();
  // Only decorative brackets were removed from the title: a real one such as
  // "(I Can't Get No) Satisfaction" has to keep its leading bracket.
  title = stripTrailingNoise(title).replace(/\s+/g, ' ').trim();

  if (artist === '' || title === '') {
    return null;
  }
  return { artist, title };
}

const CHRISTMAS_WORDS =
  /\b(christmas|xmas|crimbo|santa claus|jingle bells?|sleigh ?ride|winter wonderland|mistletoe|little drummer boy|silent night|auld lang syne|frosty the snowman)\b/i;

/**
 * Whether the name alone says this is a Christmas song. Used in addition to
 * the catalogue's own "Christmas" genre, so a seasonal song is kept off every
 * other channel even when the lookup found nothing. Deliberately narrow:
 * "Holiday" is a Madonna song as much as a season.
 */
export function looksLikeChristmas(fileNameOrPath: string): boolean {
  const parsed = parseArtistTitle(fileNameOrPath);
  return CHRISTMAS_WORDS.test(
    parsed ? parsed.title : stripExtension(baseName(fileNameOrPath)),
  );
}
