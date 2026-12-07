/**
 * Finding the music videos in the library and reading/writing what we know
 * about them.
 */
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { DrizzleDBAccess } from '../../db/schema/index.ts';
import {
  MusicVideoMetadata,
  type MusicVideoMetadataRow,
  type NewMusicVideoMetadataRow,
} from '../../db/schema/MusicVideoMetadata.ts';
import { Program } from '../../db/schema/Program.ts';
import { ProgramExternalId } from '../../db/schema/ProgramExternalId.ts';
import { musicVideoFileKey } from './titleParsing.ts';

export interface MusicVideoFile {
  /** See musicVideoFileKey: the identity that survives a Plex re-match. */
  fileKey: string;
  programId: string;
  durationMs: number;
  /** Where the media server says the file is. */
  path: string;
}

export interface PathFilter {
  /** If set, the path must contain at least one of these. */
  pathIncludes?: string[];
  /** The path must contain none of these. */
  pathExcludes?: string[];
}

export function passesPathFilter(path: string, filter: PathFilter): boolean {
  const p = path.toLowerCase();
  if (
    filter.pathIncludes?.length &&
    !filter.pathIncludes.some((s) => p.includes(s.toLowerCase()))
  ) {
    return false;
  }
  if (filter.pathExcludes?.some((s) => p.includes(s.toLowerCase()))) {
    return false;
  }
  return true;
}

/**
 * Every playable music video, one per FILE. A re-match can leave several
 * program rows for the same file; only a current one ('ok') counts, and
 * only one per file so a song can't appear twice in a lineup.
 *
 * Only `directFilePath` is used. The other path column holds the media
 * server's own URL for the stream (".../file.mkv"), which says nothing
 * about which file it is.
 */
export function loadMusicVideoFiles(
  db: DrizzleDBAccess,
  filter: PathFilter = {},
): Map<string, MusicVideoFile> {
  const rows = db
    .select({
      programId: Program.uuid,
      durationMs: Program.duration,
      path: ProgramExternalId.directFilePath,
    })
    .from(Program)
    .innerJoin(ProgramExternalId, eq(ProgramExternalId.programUuid, Program.uuid))
    .where(
      and(
        eq(Program.state, 'ok'),
        inArray(Program.type, ['other_video', 'music_video']),
        isNotNull(ProgramExternalId.directFilePath),
      ),
    )
    .orderBy(Program.uuid)
    .all();

  const files = new Map<string, MusicVideoFile>();
  for (const row of rows) {
    const path = row.path;
    if (!path || row.durationMs <= 0 || !passesPathFilter(path, filter)) {
      continue;
    }
    const fileKey = musicVideoFileKey(path);
    if (!files.has(fileKey)) {
      files.set(fileKey, {
        fileKey,
        programId: row.programId,
        durationMs: row.durationMs,
        path,
      });
    }
  }
  return files;
}

export function loadMetadata(
  db: DrizzleDBAccess,
): Map<string, MusicVideoMetadataRow> {
  return new Map(
    db
      .select()
      .from(MusicVideoMetadata)
      .all()
      .map((row) => [row.fileKey, row]),
  );
}

export function upsertMetadata(
  db: DrizzleDBAccess,
  row: NewMusicVideoMetadataRow,
): void {
  db.insert(MusicVideoMetadata)
    .values(row)
    .onConflictDoUpdate({
      target: MusicVideoMetadata.fileKey,
      set: {
        artist: sql`excluded.artist`,
        title: sql`excluded.title`,
        year: sql`excluded.year`,
        genres: sql`excluded.genres`,
        matchCount: sql`excluded.match_count`,
        christmas: sql`excluded.christmas`,
        status: sql`excluded.status`,
        source: sql`excluded.source`,
        lookedUpAt: sql`excluded.looked_up_at`,
      },
    })
    .run();
}

/**
 * Records MusicBrainz's answer for a video. `year` null means it was asked
 * and had nothing, which is recorded (checkedAt) so it isn't asked again.
 */
export function setMusicbrainzYear(
  db: DrizzleDBAccess,
  fileKey: string,
  year: number | null,
): void {
  db.update(MusicVideoMetadata)
    .set({ yearMusicbrainz: year, musicbrainzCheckedAt: Date.now() })
    .where(eq(MusicVideoMetadata.fileKey, fileKey))
    .run();
}
