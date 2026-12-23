import {
  isWithinVisibilityWindow,
  type MonthDay,
} from '@tunarr/shared/util';
import type { VisibilityWindow } from '@tunarr/types/schemas';

export interface PickableAlternate {
  id: string;
  /** Lower wins when dates overlap. */
  order: number;
  window: VisibilityWindow;
}

/**
 * Which of a channel's alternates applies on a day: the first, by order, that
 * is switched on and whose dates include it. None means the channel shows its
 * own programming. Dates repeat every year and both end days count; a range
 * may cross New Year.
 */
export function pickAlternate(
  alternates: readonly PickableAlternate[],
  when: MonthDay,
): string | null {
  const applicable = alternates
    .filter((a) => a.window.enabled && isWithinVisibilityWindow(a.window, when))
    .sort((a, b) => a.order - b.order);
  return applicable[0]?.id ?? null;
}
