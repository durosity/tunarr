import { reduce } from 'lodash-es';
import type { LineupItem } from './derived_types/Lineup.ts';

export function calculateStartTimeOffsets(
  lineup: LineupItem[] | ReadonlyArray<LineupItem>,
) {
  return reduce(
    lineup,
    (acc, item, index) => {
      acc.push(acc[index]! + item.durationMs);
      return acc;
    },
    [0],
  );
}

/**
 * Fisher-Yates shuffle, used when copying a channel with an independently
 * randomized broadcast order (same programming pool, different sequence).
 * Returns a new array; does not mutate the input.
 */
export function shuffleLineupItems<T extends LineupItem>(
  items: ReadonlyArray<T>,
): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

