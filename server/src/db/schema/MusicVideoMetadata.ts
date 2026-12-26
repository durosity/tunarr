import type { InferInsertModel, InferSelectModel } from 'drizzle-orm';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { MusicGenreBucket } from '@tunarr/types/schemas';
import type { KyselifyBetter } from './KyselifyBetter.ts';

/** How many of the matching catalogue releases carried this genre label. */
export interface GenreVote {
  genre: string;
  votes: number;
}

/**
 * Release year and genres for music videos. They come from the files' own
 * tags where those exist (tag*), and otherwise from lookups, because Plex has
 * neither for personal media (they're "other videos": it knows file names
 * only).
 *
 * Keyed by the normalized FILE NAME, not a program id. A Plex re-match mints
 * a new program row for the same file, so metadata stored on programs would
 * keep vanishing; the file name is what survives. See musicVideoFileKey.
 */
export const MusicVideoMetadata = sqliteTable(
  'music_video_metadata',
  {
    fileKey: text().primaryKey(),
    artist: text(),
    title: text(),
    /**
     * iTunes's best estimate of the release year. NOT trusted on its own: it
     * is right about 80% of the time, and wrong in a systematic way
     * (compilations with placeholder dates). See effectiveMetadata, which only
     * uses it when MusicBrainz independently agrees.
     */
    year: integer(),
    /** MusicBrainz's best estimate, the cross-check on `year`. */
    yearMusicbrainz: integer(),
    /** When MusicBrainz was asked. Null means it hasn't been, which is
     * different from "asked and found nothing" (checked, year null). */
    musicbrainzCheckedAt: integer(),
    /** Raw genre votes. Which genre channels a video belongs to is derived
     * from these when a channel is built, so remapping needs no new lookups. */
    genres: text({ mode: 'json' }).$type<GenreVote[]>(),
    /** How many catalogue results agreed this was the song. */
    matchCount: integer().notNull().default(0),
    /** A Christmas song, wherever it lives: kept off every other channel. */
    christmas: integer({ mode: 'boolean' }).notNull().default(false),
    /**
     * Corrections made by hand. They win over anything looked up, survive
     * every re-lookup, and null means "not corrected".
     */
    overrideYear: integer(),
    overrideGenres: text({ mode: 'json' }).$type<MusicGenreBucket[]>(),
    overrideChristmas: integer({ mode: 'boolean' }),
    /**
     * What the FILE says about itself: its own tags, read directly. These are
     * the source of truth where they exist, and lookups are only a fallback
     * for what they leave out. See musicVideoTags.
     *
     * The year is the tag's, or failing that the one in the file name
     * ("Artist - Title - 1997.mp4").
     */
    tagYear: integer(),
    /** The genre labels in the tag, one per entry ("Pop; R&B" is two). Null:
     * the tags have not been read, or carry no genre. */
    tagGenres: text({ mode: 'json' }).$type<string[]>(),
    /** The file is a live recording (its IS_LIVE tag). */
    tagLive: integer({ mode: 'boolean' }),
    /** Size and modified time of the file when its tags were read, so a file
     * is only read again after it changes. */
    tagsSignature: text(),
    tagsReadAt: integer(),
    status: text({ enum: ['matched', 'unmatched', 'unparseable'] }).notNull(),
    source: text().notNull().default('itunes'),
    lookedUpAt: integer().notNull(),
  },
  (table) => [
    index('music_video_metadata_status_idx').on(table.status),
    index('music_video_metadata_year_idx').on(table.year),
  ],
);

export type MusicVideoMetadataTable = KyselifyBetter<typeof MusicVideoMetadata>;
export type MusicVideoMetadataRow = InferSelectModel<typeof MusicVideoMetadata>;
export type NewMusicVideoMetadataRow = InferInsertModel<
  typeof MusicVideoMetadata
>;
