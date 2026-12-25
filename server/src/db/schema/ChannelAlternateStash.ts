import type { InferInsertModel, InferSelectModel } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type {
  AdBreakConfig,
  MusicChannelRule,
} from '@tunarr/types/schemas';
import type { ChannelIcon } from '@tunarr/types';
import type { Lineup } from '../derived_types/Lineup.ts';
import { Channel } from './Channel.ts';
import type { KyselifyBetter } from './KyselifyBetter.ts';

/**
 * What a channel was before an alternate took it over, so it can be put back
 * exactly. Only the things an alternate replaces are kept; everything else
 * (number, group, transcoding, the person's other settings) is never touched.
 */
export interface AlternateStash {
  /**
   * The channel's own name. Kept for reference only: an alternate shows under
   * its own name (the channel's `alternateName`) and never replaces the
   * channel's, so there is nothing to put back. (Switches made before that was
   * so replaced it, and are converted when next looked at; see nameOverlay.)
   */
  name: string;
  /**
   * Set once this switch leaves the channel's own name alone. Missing on a
   * stash from before that: it replaced the name, and still needs fixing.
   */
  nameOverlay?: boolean;
  /**
   * The channel's own thumbnail. Kept only for a stash from before alternates
   * stopped replacing it: the alternate's thumbnail, watermark and guide blocks
   * are now added on top (the channel's `alternateOverlay`) and the channel's
   * own are never touched.
   */
  icon: ChannelIcon;
  /**
   * Set once this switch leaves the channel's own thumbnail alone. Missing on a
   * stash from before that: it replaced the thumbnail, and still needs fixing.
   */
  displayOverlay?: boolean;
  musicRule: MusicChannelRule | null;
  mirrorOfChannelId: string | null;
  adBreakConfig: AdBreakConfig | null;
  /** The whole lineup, including any schedule it was built from. */
  lineup: Lineup;
}

/**
 * One row per channel currently showing an alternate. Its existence means the
 * channel is not showing its own programming.
 */
export const ChannelAlternateStash = sqliteTable('channel_alternate_stash', {
  channelUuid: text()
    .primaryKey()
    .references(() => Channel.uuid, { onDelete: 'cascade' }),
  /** The alternate (a channel id) that is applied. */
  alternateUuid: text().notNull(),
  /**
   * 'applying' while the switch is being made and 'active' once complete. A
   * restart in between finds 'applying' and finishes the job.
   */
  status: text({ enum: ['applying', 'active'] }).notNull(),
  stash: text({ mode: 'json' }).$type<AlternateStash>().notNull(),
  appliedAt: integer().notNull(),
});

export type ChannelAlternateStashTable = KyselifyBetter<
  typeof ChannelAlternateStash
>;
export type ChannelAlternateStashRow = InferSelectModel<
  typeof ChannelAlternateStash
>;
export type NewChannelAlternateStashRow = InferInsertModel<
  typeof ChannelAlternateStash
>;
