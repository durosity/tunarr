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


/**
 * The part of a lineup a mirror channel copies from its source: everything
 * except ad breaks inserted by the between-items ad break feature. Those are
 * a presentation layer on top of the content, laid out for the source's
 * order; shuffled in among the content they'd land in random places, so a
 * mirror drops them and (if wanted) gets its own from its own ad break
 * config.
 */
export function mirrorPool<T extends LineupItem>(
  items: ReadonlyArray<T>,
): T[] {
  return items.filter(
    (item) => !(item.type === 'content' && item.fillerType === 'break'),
  );
}

function poolKey(item: LineupItem): string {
  switch (item.type) {
    case 'content':
      return `c:${item.id}:${item.durationMs}`;
    case 'redirect':
      return `r:${item.channel}:${item.durationMs}`;
    default:
      return `o:${item.durationMs}`;
  }
}

/**
 * An order-independent fingerprint of a lineup's mirrorable content. Two
 * lineups with the same signature hold the same programs, whatever order
 * they're in -- which is how a mirror tells "the source's content changed,
 * reshuffle" from "the source was saved again with nothing new, leave my
 * order alone".
 */
export function lineupPoolSignature(
  items: ReadonlyArray<LineupItem>,
): string {
  return mirrorPool(items).map(poolKey).sort().join('|');
}

/** A mirror's lineup: the source's pool, freshly shuffled. */
export function buildMirrorItems(
  sourceItems: ReadonlyArray<LineupItem>,
): LineupItem[] {
  return shuffleLineupItems(mirrorPool(sourceItems));
}
