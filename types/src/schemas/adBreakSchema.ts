import z from 'zod/v4';

/**
 * Where a channel inserts ad breaks between separate lineup items -- e.g.
 * "a break after every 3 music videos" -- as distinct from the mid-roll
 * system (CommonSlots.ts's MidRollConfigSchema), which splits WITHIN one
 * long-form program's own runtime. Both reuse the same underlying
 * duration-range/tolerance idea and the same filler-picking machinery, but
 * this one triggers on item count in a lineup, not on offset-into-a-program.
 */
export const AdBreakTargetSchema = z
  .discriminatedUnion('mode', [
    z.object({
      mode: z.literal('count'),
      // Insert exactly this many filler items per break, regardless of
      // their total duration.
      adCount: z.number().int().positive(),
    }),
    z.object({
      mode: z.literal('duration'),
      // Fixed target (simple case).
      breakDurationMs: z.number().positive().optional(),
      // Range (the "+/- X seconds" case): a random target is picked per
      // break from this range, then filled with as many filler items as
      // fit without exceeding it.
      breakDurationMinMs: z.number().positive().optional(),
      breakDurationMaxMs: z.number().positive().optional(),
    }),
  ])
  .refine(
    (data) => {
      if (data.mode !== 'duration') return true;
      return (
        data.breakDurationMs !== undefined ||
        (data.breakDurationMinMs !== undefined &&
          data.breakDurationMaxMs !== undefined)
      );
    },
    {
      message:
        'Duration mode needs either breakDurationMs or both breakDurationMinMs and breakDurationMaxMs',
    },
  )
  .refine(
    (data) => {
      if (data.mode !== 'duration') return true;
      if (
        data.breakDurationMinMs === undefined &&
        data.breakDurationMaxMs === undefined
      ) {
        return true;
      }
      return (
        data.breakDurationMinMs !== undefined &&
        data.breakDurationMaxMs !== undefined &&
        data.breakDurationMaxMs >= data.breakDurationMinMs
      );
    },
    {
      message:
        'breakDurationMinMs and breakDurationMaxMs must both be set, and max >= min',
    },
  );

export type AdBreakTarget = z.infer<typeof AdBreakTargetSchema>;

export const AdBreakConfigSchema = z.object({
  enabled: z.boolean().default(true),
  fillerListId: z.uuid(),
  // Insert a break after every Nth content item in the lineup (filler/flex
  // items already present don't count towards N).
  everyNItems: z.number().int().positive(),
  target: AdBreakTargetSchema,
});

export type AdBreakConfig = z.infer<typeof AdBreakConfigSchema>;
