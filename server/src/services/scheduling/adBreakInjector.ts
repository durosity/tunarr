/**
 * Inserts ad breaks between separate content items in a manual (non-
 * schedule) lineup -- e.g. "a break after every 3 music videos" -- as
 * distinct from the mid-roll system (midRollBreakRules.ts), which splits
 * WITHIN one long-form program's own runtime.
 *
 * Deliberately simpler than FillerPickerV2's channel-wide, cooldown-aware
 * weighted picking: this just shuffles the configured filler list and
 * consumes it in order, reshuffling once exhausted. The `everyNItems`
 * spacing already prevents the same ad from playing back-to-back; adding
 * full history/cooldown tracking on top would be a lot of machinery for
 * marginal benefit here, and can be layered on later if it turns out to
 * matter in practice.
 */
import type { AdBreakConfig } from '@tunarr/types/schemas';
import { calculateStartTimeOffsets } from '../../db/lineupUtil.ts';
import type { LineupItem } from '../../db/derived_types/Lineup.ts';

export interface FillerCandidate {
  uuid: string;
  duration: number;
}

export interface AdBreakApplyResult {
  items: LineupItem[];
  startTimeOffsets: number[];
  breaksInserted: number;
  adsInserted: number;
}

// Deliberately returns plain boolean, not a type predicate: it only tests
// ONE value of the fillerType field, not "is this a ContentItem at all" --
// a predicate here would make `.filter(item => !isAutoBreakItem(item))`
// narrow away every ContentItem, not just the break-tagged ones.
function isAutoBreakItem(item: LineupItem): boolean {
  return item.type === 'content' && item.fillerType === 'break';
}

/** Fisher-Yates, reused rather than importing the channel-copy one to keep
 * this module self-contained and independently testable. */
function shuffle<T>(items: readonly T[]): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

/** A shuffled, repeating supply of filler candidates: reshuffles once
 * exhausted rather than stopping, so a short filler list still fills
 * however many ads/however much duration is asked for. */
function makeFillerSupply(candidates: readonly FillerCandidate[]) {
  let pool: FillerCandidate[] = [];
  return function next(): FillerCandidate | null {
    if (candidates.length === 0) return null;
    if (pool.length === 0) {
      pool = shuffle(candidates);
    }
    return pool.shift()!;
  };
}

function pickForCount(
  supply: () => FillerCandidate | null,
  adCount: number,
): FillerCandidate[] {
  const picked: FillerCandidate[] = [];
  for (let i = 0; i < adCount; i++) {
    const candidate = supply();
    if (!candidate) break; // filler list is empty
    picked.push(candidate);
  }
  return picked;
}

function pickForDuration(
  supply: () => FillerCandidate | null,
  targetDurationMs: number,
  maxConsecutiveMisses = 10,
): FillerCandidate[] {
  const picked: FillerCandidate[] = [];
  let totalDuration = 0;
  let consecutiveMisses = 0;

  while (
    totalDuration < targetDurationMs &&
    consecutiveMisses < maxConsecutiveMisses
  ) {
    const candidate = supply();
    if (!candidate) break; // filler list is empty

    const remaining = targetDurationMs - totalDuration;
    if (candidate.duration <= 0 || candidate.duration > remaining) {
      consecutiveMisses++;
      continue;
    }

    picked.push(candidate);
    totalDuration += candidate.duration;
    consecutiveMisses = 0;
  }

  return picked;
}

function resolveBreakDuration(
  config: Extract<AdBreakConfig['target'], { mode: 'duration' }>,
  randomInt: (min: number, max: number) => number,
): number {
  if (
    config.breakDurationMinMs !== undefined &&
    config.breakDurationMaxMs !== undefined
  ) {
    return randomInt(config.breakDurationMinMs, config.breakDurationMaxMs);
  }
  return config.breakDurationMs!;
}

function pickBreak(
  supply: () => FillerCandidate | null,
  config: AdBreakConfig,
  randomInt: (min: number, max: number) => number,
): FillerCandidate[] {
  if (config.target.mode === 'count') {
    return pickForCount(supply, config.target.adCount);
  }
  const targetDurationMs = resolveBreakDuration(config.target, randomInt);
  return pickForDuration(supply, targetDurationMs);
}

/**
 * Pure function: no DB access. `fillerCandidates` is the already-loaded
 * content of the configured filler list; `randomInt` is injectable so
 * tests can make duration-range picks deterministic.
 */
export function applyAdBreaksToItems(
  items: readonly LineupItem[],
  config: AdBreakConfig,
  fillerCandidates: readonly FillerCandidate[],
  randomInt: (min: number, max: number) => number = (min, max) =>
    min + Math.floor(Math.random() * (max - min + 1)),
): AdBreakApplyResult {
  // Strip any breaks this function inserted on a previous run, so re-running
  // against updated content doesn't pile up stale ad breaks alongside fresh
  // ones -- every run rebuilds breaks from the current content fresh.
  const withoutOldBreaks = items.filter((item) => !isAutoBreakItem(item));

  const supply = makeFillerSupply(fillerCandidates);
  const result: LineupItem[] = [];
  let contentCount = 0;
  let breaksInserted = 0;
  let adsInserted = 0;

  for (const item of withoutOldBreaks) {
    result.push(item);

    // Only real content counts towards the spacing -- filler/flex/redirect
    // items already in the lineup (vintage-ad filler lists, mid-roll, etc.)
    // don't reset or advance the count.
    if (item.type !== 'content') {
      continue;
    }
    if (item.fillerListId !== undefined) {
      continue;
    }

    contentCount++;
    if (contentCount % config.everyNItems !== 0) {
      continue;
    }

    const picked = pickBreak(supply, config, randomInt);
    if (picked.length === 0) {
      continue; // filler list is empty; nothing to insert
    }

    for (const candidate of picked) {
      result.push({
        type: 'content',
        id: candidate.uuid,
        durationMs: candidate.duration,
        fillerListId: config.fillerListId,
        fillerType: 'break',
      });
    }
    breaksInserted++;
    adsInserted += picked.length;
  }

  return {
    items: result,
    startTimeOffsets: calculateStartTimeOffsets(result),
    breaksInserted,
    adsInserted,
  };
}
