import type { Lineup } from '../../db/derived_types/Lineup.ts';
import type { UpdateChannelLineupRequest } from '../../db/interfaces/IChannelDB.ts';

/**
 * A save request that makes a channel's lineup file exactly `lineup`.
 *
 * Saving only sets the fields a request mentions, so swapping one lineup for
 * another with a partial request would leave the old one's schedule, cycles or
 * on-demand settings behind. Every field is stated here: the ones the lineup
 * doesn't have are cleared.
 */
export function replaceLineupRequest(lineup: Lineup): UpdateChannelLineupRequest {
  return {
    version: lineup.version,
    items: [...lineup.items],
    startTimeOffsets: [...lineup.startTimeOffsets],
    schedule: lineup.schedule ?? null,
    scheduleSeed: lineup.scheduleSeed ?? null,
    scheduleProgramIds: lineup.scheduleProgramIds ?? null,
    rebuildEachCycle: lineup.rebuildEachCycle ?? null,
    cycles: lineup.cycles ?? null,
    nextCycleSnapshot: lineup.nextCycleSnapshot ?? null,
    // The save request treats null as "clear" for this field too, though its
    // type doesn't say so.
    onDemandConfig: (lineup.onDemandConfig ?? null) as never,
  };
}
