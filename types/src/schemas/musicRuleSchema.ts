import z from 'zod/v4';

/**
 * The genre channels a music video can belong to. Deliberately coarser than
 * the catalogue's own genre labels ("Alternative", "Indie Rock", "Grunge"...):
 * the mapping from labels to these lives on the server, so it can be tuned
 * without re-looking-up anything.
 */
export const MUSIC_GENRE_BUCKETS = [
  'pop',
  'rock',
  'indie_alt',
  'electronic_dance',
  'country',
] as const;

export const MusicGenreBucketSchema = z.enum(MUSIC_GENRE_BUCKETS);
export type MusicGenreBucket = z.infer<typeof MusicGenreBucketSchema>;

/**
 * Makes a channel's lineup a computed one: every music video that matches,
 * freshly shuffled, rebuilt whenever the metadata behind it changes. Such a
 * channel's programming can't be hand-edited, like a mirror.
 *
 * A video matches if it satisfies EVERY part of the rule that is set: any
 * of the decades AND any of the genres AND the path filters. A song can
 * carry several genres, so it can match several genre channels. With no
 * decades or genres at all the rule matches everything the path filters
 * allow, which is how a "Mix" channel is made.
 *
 * Christmas songs never match, whatever the rule says.
 */
export const MusicChannelRuleSchema = z.object({
  /** Start years of decades, so 1980 means 1980-1989. */
  decades: z.array(z.number().int().min(1900).max(2090)).optional(),
  genres: z.array(MusicGenreBucketSchema).optional(),
  /** If set, a video's file path must contain at least one of these. */
  pathIncludes: z.array(z.string().min(1)).optional(),
  /** A video whose file path contains any of these never matches. */
  pathExcludes: z.array(z.string().min(1)).optional(),
});

export type MusicChannelRule = z.infer<typeof MusicChannelRuleSchema>;
