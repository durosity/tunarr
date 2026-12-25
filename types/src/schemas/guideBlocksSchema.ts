import z from 'zod/v4';

/**
 * What one block of the guide says. A channel can have several, used in turn
 * through the day (the first for the day's first block, and so on, starting
 * again when they run out).
 */
export const GuideBlockEntrySchema = z.object({
  // The programme title. Blank means the channel's own name.
  title: z.string().max(200),
  // The programme description, such as "The best of 90s music". Blank means
  // none.
  description: z.string().max(2000),
});

/**
 * Replaces a channel's guide, in Plex and in Tunarr's own Guide page, with long
 * blocks of the same text, instead of one tiny box per programme. For channels
 * of short items, such as music videos, where the real guide is unreadable. It
 * changes only what the guide says: what actually plays is untouched.
 *
 * Blocks start at midnight and are `hours` long, so 2 gives 00:00 to 02:00,
 * 02:00 to 04:00 and so on. A block never runs over midnight, so a length that
 * doesn't divide the day leaves a shorter last block.
 */
export const GuideBlocksSchema = z.object({
  enabled: z.boolean(),
  hours: z.number().int().min(1).max(24),
  // Staggered unless explicitly false (so blocks saved before this existed
  // are staggered too): each channel's blocks start at their own time, and vary
  // a little in length, instead of every channel's starting together on the
  // hour. Off gives blocks of exactly `hours`, from midnight.
  stagger: z.boolean().optional(),
  entries: z.array(GuideBlockEntrySchema).min(1).max(24),
});

export type GuideBlockEntry = z.infer<typeof GuideBlockEntrySchema>;
export type GuideBlocks = z.infer<typeof GuideBlocksSchema>;

// The lengths offered in the settings screen.
export const GuideBlockHourChoices = [1, 2, 3, 4, 6, 8, 12, 24] as const;

export const DefaultGuideBlocks: GuideBlocks = {
  enabled: false,
  hours: 2,
  stagger: true,
  entries: [{ title: '', description: '' }],
};
