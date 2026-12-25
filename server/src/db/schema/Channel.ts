import type { InferInsertModel, InferSelectModel } from 'drizzle-orm';
import { inArray, relations } from 'drizzle-orm';
import {
  check,
  getTableConfig,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';
import type { Insertable, Selectable, Updateable } from 'kysely';
import type { ChannelAlternateOverlay } from '@tunarr/types';
import type {
  AdBreakConfig,
  MusicChannelRule,
  VisibilityWindow,
  GuideBlocks,
} from '@tunarr/types/schemas';
import {
  ChannelStreamModes,
  type ChannelIcon,
  type ChannelOfflineSettings,
  type ChannelTranscodingSettings,
  type ChannelWatermark,
} from './base.ts';
import { ChannelFillerShow } from './ChannelFillerShow.ts';
import { ChannelPrograms } from './ChannelPrograms.ts';
import type { KyselifyBetter } from './KyselifyBetter.ts';
import { ProgramPlayHistory } from './ProgramPlayHistory.ts';
import { StreamSelectionProfile } from './StreamSelectionProfile.ts';
import { TranscodeConfig } from './TranscodeConfig.ts';

export const Channel = sqliteTable(
  'channel',
  {
    uuid: text().primaryKey(),
    createdAt: integer(),
    updatedAt: integer(),
    disableFillerOverlay: integer({ mode: 'boolean' }).default(false),
    duration: integer().notNull(),
    // millis
    fillerRepeatCooldown: integer(),
    groupTitle: text(),
    guideFlexTitle: text(),
    guideMinimumDuration: integer().notNull(),
    icon: text({ mode: 'json' }).$type<ChannelIcon>().notNull(),
    name: text().notNull(),
    number: integer().notNull().unique(),
    offline: text({ mode: 'json' }).$type<ChannelOfflineSettings>().notNull(),
    startTime: integer().notNull(),
    stealth: integer({ mode: 'boolean' }).default(false),
    streamMode: text({ enum: ChannelStreamModes }).default('hls').notNull(),
    transcoding: text({ mode: 'json' }).$type<ChannelTranscodingSettings>(),
    transcodeConfigId: text().notNull(),
    watermark: text({ mode: 'json' }).$type<ChannelWatermark>(),
    adBreakConfig: text({ mode: 'json' }).$type<AdBreakConfig>(),
    // When set, the lineup is computed from music video metadata; see
    // MusicChannelRuleService.
    musicRule: text({ mode: 'json' }).$type<MusicChannelRule>(),
    // When set and enabled, the channel is hidden (as if Stealth) outside this
    // part of the year. See channelVisibility.
    visibilityWindow: text({ mode: 'json' }).$type<VisibilityWindow>(),
    // When set, this channel is a mirror: its lineup is the source channel's
    // content in an independently shuffled order, rebuilt automatically
    // whenever the source's lineup changes. See LineupRepository.syncMirrorsOf.
    mirrorOfChannelId: text().references((): AnySQLiteColumn => Channel.uuid, {
      onDelete: 'set null',
    }),
    // When set, this is not a channel in its own right but an ALTERNATE of that
    // channel: a complete set of programming (a hand-built list, a schedule, a
    // music rule, a mirror...) that replaces the parent's for part of the year,
    // such as Christmas. It is a real channel row so that it is edited with the
    // ordinary channel screens, but it is never advertised or listed. Its own
    // visibilityWindow holds the dates it applies on. See
    // ChannelAlternatesService.
    alternateOfChannelId: text().references(
      (): AnySQLiteColumn => Channel.uuid,
      { onDelete: 'cascade' },
    ),
    // Priority among one channel's alternates; when dates overlap the lowest
    // wins.
    alternateOrder: integer(),
    // While an alternate is on this channel: the name it is shown under in the
    // guide, Plex and the playlist. The channel's own `name` is never touched,
    // so it stays editable all year. See channelDisplayName.
    alternateName: text(),
    // On a mirror: the name it is shown under while the channel it follows is
    // shown under another. Worked out by ChannelAlternatesService; see
    // mirrorShownName. Null most of the time.
    mirrorShownName: text(),
    // While an alternate is on this channel: what it adds on top of the
    // channel's own settings (its thumbnail, watermark and guide blocks, each
    // only where the alternate has one of its own). The channel's own `icon`,
    // `watermark` and `guideBlocks` are never touched, so they stay editable all
    // year. See channelDisplayIcon and friends.
    alternateOverlay: text({ mode: 'json' }).$type<ChannelAlternateOverlay>(),
    // When set and enabled, the guide (Plex and Tunarr's own) shows long blocks of
    // text instead of one box per programme. See guideBlocks.
    guideBlocks: text({ mode: 'json' }).$type<GuideBlocks>(),
    subtitlesEnabled: integer({ mode: 'boolean' }).default(false),
    useEtvNext: integer({ mode: 'boolean' }).default(false),
    streamSelectionProfileId: text().references(
      () => StreamSelectionProfile.uuid,
      { onDelete: 'set null' },
    ),
  },
  (table) => [
    uniqueIndex('channel_number_unique').on(table.number),
    check(
      'channel_stream_mode_check',
      inArray(table.streamMode, table.streamMode.enumValues).inlineParams(),
    ),
  ],
);

export type ChannelTable = KyselifyBetter<typeof Channel>;

type ChannelFields<Alias extends string = 'channel'> =
  readonly `${Alias}.${keyof ChannelTable}`[];

const ChannelTableKeys = getTableConfig(Channel).columns.map(
  (col) => col.name,
) as (keyof (typeof Channel)['_']['columns'])[];

export const AllChannelTableKeys: ChannelFields = ChannelTableKeys.map(
  (key) => `channel.${key}` as const,
);

export type Channel = Selectable<ChannelTable>;
export type NewChannel = Insertable<ChannelTable>;
export type ChannelUpdate = Updateable<ChannelTable>;
export type ChannelOrm = InferSelectModel<typeof Channel>;
export type NewChannelOrm = InferInsertModel<typeof Channel>;

export const ChannelRelations = relations(Channel, ({ many, one }) => ({
  channelPrograms: many(ChannelPrograms),
  channelFillerShow: many(ChannelFillerShow),
  playHistory: many(ProgramPlayHistory),
  transcodeConfig: one(TranscodeConfig, {
    fields: [Channel.transcodeConfigId],
    references: [TranscodeConfig.uuid],
  }),
}));
