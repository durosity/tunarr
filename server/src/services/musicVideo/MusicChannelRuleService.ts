import type { MusicChannelRule } from '@tunarr/types/schemas';
import { isNotNull } from 'drizzle-orm';
import { inject, injectable } from 'inversify';
import type { ChannelDB } from '../../db/ChannelDB.ts';
import type { LineupItem } from '../../db/derived_types/Lineup.ts';
import { lineupPoolSignature, shuffleLineupItems } from '../../db/lineupUtil.ts';
import { Channel } from '../../db/schema/Channel.ts';
import type { DrizzleDBAccess } from '../../db/schema/index.ts';
import { KEYS } from '../../types/inject.ts';
import { LoggerFactory } from '../../util/logging/LoggerFactory.ts';
import { loadMetadata, loadMusicVideoFiles } from './musicVideoLibrary.ts';
import { isMeaningfulMusicRule, matchesMusicRule } from './ruleMatching.ts';

/** The channel can't be built from a rule, and the message says why. */
export class MusicRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MusicRuleError';
  }
}

export interface RebuildResult {
  channelId: string;
  /** How many videos currently match the rule. */
  matched: number;
  /** Whether the channel's lineup was replaced. */
  changed: boolean;
  /** Why it wasn't, when it wasn't. */
  note?: string;
}

/**
 * Builds the lineup of a rule-based channel (decade, genre, mix): every music
 * video that matches its rule, freshly shuffled.
 */
@injectable()
export class MusicChannelRuleService {
  readonly #logger = LoggerFactory.child({
    className: MusicChannelRuleService.name,
  });

  constructor(
    @inject(KEYS.DrizzleDB) private db: DrizzleDBAccess,
    @inject(KEYS.ChannelDB) private channelDB: ChannelDB,
  ) {}

  /** The lineup a rule describes right now, in a fresh shuffle. */
  computeItems(rule: MusicChannelRule): LineupItem[] {
    const metadata = loadMetadata(this.db);
    const items: LineupItem[] = [];

    for (const file of loadMusicVideoFiles(this.db).values()) {
      const meta = metadata.get(file.fileKey);
      if (matchesMusicRule(rule, { path: file.path, meta })) {
        items.push({
          type: 'content',
          id: file.programId,
          durationMs: file.durationMs,
        });
      }
    }
    return shuffleLineupItems(items);
  }

  /**
   * Rebuilds one channel from its rule. Unless `reshuffle` is set, a channel
   * whose matching videos haven't changed keeps its order, so the channel
   * isn't reshuffled mid-watch every time metadata is refreshed. A rule that
   * currently matches nothing leaves the lineup alone rather than emptying a
   * channel that may still be playing.
   */
  async rebuildChannel(
    channelId: string,
    { reshuffle = false }: { reshuffle?: boolean } = {},
  ): Promise<RebuildResult> {
    const channel = await this.channelDB.getChannel(channelId);
    if (!channel) {
      throw new MusicRuleError(`Channel ${channelId} was not found.`);
    }
    const rule = channel.musicRule;
    if (!rule) {
      throw new MusicRuleError('This channel has no music rule to build from.');
    }
    if (!isMeaningfulMusicRule(rule)) {
      throw new MusicRuleError(
        'A music rule needs at least a decade, a genre or a folder to include, or it would take every video there is.',
      );
    }

    const items = this.computeItems(rule);
    if (items.length === 0) {
      return {
        channelId,
        matched: 0,
        changed: false,
        note: 'Nothing matches this rule yet. Music video metadata may still need looking up.',
      };
    }

    if (!reshuffle) {
      const current = await this.channelDB.loadLineup(channelId);
      if (lineupPoolSignature(current.items) === lineupPoolSignature(items)) {
        return {
          channelId,
          matched: items.length,
          changed: false,
          note: 'Already up to date.',
        };
      }
    }

    await this.channelDB.saveLineup(channelId, { items });
    // The lineup only lists videos. Which programs belong to the channel is
    // recorded separately, and it's that record the guide and player read, so
    // without this the channel would look empty.
    await this.channelDB.setChannelPrograms(channelId, items);
    return { channelId, matched: items.length, changed: true };
  }

  /** Rebuilds every rule-based channel. One failing doesn't stop the rest. */
  async rebuildAll(): Promise<RebuildResult[]> {
    const channels = this.db
      .select({ uuid: Channel.uuid })
      .from(Channel)
      .where(isNotNull(Channel.musicRule))
      .all();

    const results: RebuildResult[] = [];
    for (const { uuid } of channels) {
      try {
        results.push(await this.rebuildChannel(uuid));
      } catch (err) {
        this.#logger.error(err, 'Failed to rebuild music channel %s', uuid);
      }
    }
    return results;
  }
}
