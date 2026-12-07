/**
 * Working out how to skip ahead on a channel.
 *
 * A Tunarr channel has no playhead to move. What's airing is a pure function
 * of the channel's `startTime` and the current wall-clock time: the lineup
 * loops forever, and the position in it is `(now - startTime) mod duration`.
 * So skipping means moving `startTime` back by however much of the lineup
 * needs to be jumped over, which advances the position by exactly that much.
 *
 * Kept free of I/O so the arithmetic (cycle wrap-around, filler handling,
 * the stream's own tail-skipping rule) can be tested directly.
 */
import type { Lineup, LineupItem } from '../db/derived_types/Lineup.ts';
import { calculateStreamDuration } from '../stream/StreamProgramCalculator.ts';

/** The request can't be satisfied; the message says why and is safe to show. */
export class SkipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SkipError';
  }
}

export interface SkippedItem {
  /** Position in the lineup. */
  index: number;
  item: LineupItem;
  /** How much of it hadn't played yet (the full duration, bar the first). */
  skippedMs: number;
}

export interface SkipPlan {
  newStartTime: number;
  /** How far the channel's position moves forward. */
  advanceMs: number;
  skipped: SkippedItem[];
  /** Lineup index of the item that will play next. */
  landedIndex: number;
}

export interface SkipArgs {
  now: number;
  channelStartTime: number;
  channelDuration: number;
  lineup: Lineup;
  /** How many items to skip. Defaults to 1. */
  count?: number;
  /**
   * Keep going past filler (ad breaks, mid-roll filler) so the channel lands
   * on real content. Without it, skipping a video that is followed by an ad
   * break lands on the ad break.
   */
  skipFiller?: boolean;
}

/** Filler of any kind: ad breaks, mid-roll breaks, filler-list items. */
export function isFillerItem(item: LineupItem): boolean {
  return (
    item.type === 'content' &&
    (item.fillerListId !== undefined || item.fillerType !== undefined)
  );
}

export function planSkip({
  now,
  channelStartTime,
  channelDuration,
  lineup,
  count = 1,
  skipFiller = false,
}: SkipArgs): SkipPlan {
  const { items } = lineup;
  const n = items.length;

  if (n < 2) {
    throw new SkipError(
      'There is nothing to skip to: this channel has fewer than two items.',
    );
  }
  if (!Number.isInteger(count) || count < 1 || count > n - 1) {
    throw new SkipError(
      `count must be a whole number from 1 to ${n - 1} for this channel.`,
    );
  }
  if (now < channelStartTime) {
    throw new SkipError(
      "This channel's start time is in the future, so nothing is playing yet.",
    );
  }
  if (channelDuration <= 0) {
    throw new SkipError('This channel has no duration, so it cannot be skipped.');
  }

  // Ask the stream's own calculation rather than redoing it, so "what is
  // playing" can never disagree with what a viewer is actually being served
  // (it also moves on early from the last few seconds of a long item).
  const { timeElapsed, currentProgramIndex } = calculateStreamDuration(
    now,
    channelStartTime,
    channelDuration,
    lineup,
  );
  const current = items[currentProgramIndex];
  if (current === undefined) {
    throw new SkipError('Could not work out what is playing on this channel.');
  }

  // The rest of the current item, then each whole item after it.
  const skipped: SkippedItem[] = [
    {
      index: currentProgramIndex,
      item: current,
      skippedMs: Math.max(0, current.durationMs - timeElapsed),
    },
  ];
  let landedIndex = (currentProgramIndex + 1) % n;

  for (let extra = 1; extra < count; extra++) {
    const item = items[landedIndex]!;
    skipped.push({ index: landedIndex, item, skippedMs: item.durationMs });
    landedIndex = (landedIndex + 1) % n;
  }

  if (skipFiller) {
    // Bounded by the lineup length so a lineup that is all filler can't spin.
    for (let guard = 0; guard < n && isFillerItem(items[landedIndex]!); guard++) {
      const item = items[landedIndex]!;
      skipped.push({ index: landedIndex, item, skippedMs: item.durationMs });
      landedIndex = (landedIndex + 1) % n;
    }
  }

  const advanceMs = skipped.reduce((sum, s) => sum + s.skippedMs, 0);

  return {
    newStartTime: channelStartTime - advanceMs,
    advanceMs,
    skipped,
    landedIndex,
  };
}
