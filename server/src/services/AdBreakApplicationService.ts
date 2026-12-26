import { inject, injectable } from 'inversify';
import type { IFillerListDB } from '../db/interfaces/IFillerListDB.ts';
import type { ChannelDB } from '../db/ChannelDB.ts';
import { KEYS } from '../types/inject.ts';
import {
  applyAdBreaksToItems,
  type AdBreakApplyResult,
  type FillerCandidate,
} from './scheduling/adBreakInjector.ts';

export interface AdBreakApplicationResult extends Partial<AdBreakApplyResult> {
  channelId: string;
  skipped?: string;
}

/**
 * Thin DB-facing wrapper around the pure adBreakInjector logic: loads the
 * channel's configured ad-break settings and its current manual lineup,
 * loads the configured filler list's actual programs, runs the pure
 * insertion function, and saves the result back if anything changed.
 */
@injectable()
export class AdBreakApplicationService {
  constructor(
    @inject(KEYS.ChannelDB) private channelDB: ChannelDB,
    @inject(KEYS.FillerListDB) private fillerListDB: IFillerListDB,
  ) {
    // A mirror is rebuilt from its source's content, which drops the ad breaks
    // (the source's would sit in random places). It gets its own from its own
    // config, so put them back each time. Channels with no ad break config are
    // skipped by applyToChannel.
    this.channelDB.onMirrorRebuilt(async (mirrorId) => {
      await this.applyToChannel(mirrorId);
    });
  }

  async applyToChannel(channelId: string): Promise<AdBreakApplicationResult> {
    const channel = await this.channelDB.getChannel(channelId);
    if (!channel) {
      throw new Error(`Channel not found: ${channelId}`);
    }

    const config = channel.adBreakConfig;
    if (!config || !config.enabled) {
      return {
        channelId,
        skipped:
          'No ad break configuration is set for this channel, or it is disabled.',
      };
    }

    const lineup = await this.channelDB.loadLineup(channelId);
    if (lineup.schedule) {
      return {
        channelId,
        skipped:
          'This channel uses a time/random schedule rather than a hand-edited ' +
          'list. Between-item ad breaks are only supported on manual lineups ' +
          'for now -- the schedule regenerates the lineup from its slot ' +
          'definitions, which would undo inserted breaks on the next rebuild.',
      };
    }

    const fillerPrograms = await this.fillerListDB.getFillerPrograms(
      config.fillerListId,
    );
    const candidates: FillerCandidate[] = fillerPrograms.map((p) => ({
      uuid: p.uuid,
      duration: p.duration,
    }));

    const result = applyAdBreaksToItems(lineup.items, config, candidates);

    if (
      result.breaksInserted > 0 ||
      result.items.length !== lineup.items.length
    ) {
      await this.channelDB.saveLineup(channelId, {
        ...lineup,
        items: result.items,
        startTimeOffsets: result.startTimeOffsets,
      });
      // The ads come from a filler list, so they aren't part of the channel's
      // own programs. Which programs belong to a channel is recorded
      // separately from its lineup, and the guide and player read that record:
      // without this, they log "Failed to materialize program" for every ad,
      // the guide comes out empty and now-playing names the wrong video. It
      // also unlinks ads that a re-apply no longer uses.
      await this.channelDB.setChannelPrograms(channelId, result.items);
    }

    return { channelId, ...result };
  }
}
