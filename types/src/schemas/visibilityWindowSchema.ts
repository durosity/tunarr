import z from 'zod/v4';

// February counts as 29 days: the window repeats every year, so a range may
// end on 29 February and simply never includes it in a non-leap year.
const MAX_DAYS_IN_MONTH = [
  0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
] as const;

const dayOfMonthValid = (month: number, day: number) =>
  day <= MAX_DAYS_IN_MONTH[month]!;

/**
 * A channel shown only for part of the year, such as Christmas channels from
 * 1 December to 26 December. Outside the window the channel is hidden the way
 * Stealth mode hides it. The range repeats every year, includes both end
 * days, and may cross New Year (20 December to 5 January).
 *
 * `enabled` lets the dates be kept while the behaviour is switched off. A
 * disabled window is always valid and hides nothing, which is what the edit
 * form sends for a channel that has none.
 */
export const VisibilityWindowSchema = z
  .object({
    enabled: z.boolean(),
    startMonth: z.number().int().min(1).max(12),
    startDay: z.number().int().min(1).max(31),
    endMonth: z.number().int().min(1).max(12),
    endDay: z.number().int().min(1).max(31),
  })
  .refine((w) => dayOfMonthValid(w.startMonth, w.startDay), {
    message: 'The start date is not a real day of that month.',
    path: ['startDay'],
  })
  .refine((w) => dayOfMonthValid(w.endMonth, w.endDay), {
    message: 'The end date is not a real day of that month.',
    path: ['endDay'],
  });

export type VisibilityWindow = z.infer<typeof VisibilityWindowSchema>;
