import z from 'zod/v4';
import type { TupleToUnion } from '../util.js';
import { AdBreakConfigSchema } from './adBreakSchema.js';
import { MusicChannelRuleSchema } from './musicRuleSchema.js';
import { GuideBlocksSchema } from './guideBlocksSchema.js';
import { VisibilityWindowSchema } from './visibilityWindowSchema.js';
import { ResolutionSchema } from './miscSchemas.js';
import { ProgramSchema } from './programmingSchema.js';
import { SubtitlePreference } from './subtitleSchema.js';
import {
  ChannelIconSchema,
  ContentProgramTypeSchema,
  StrictChannelIconSchema,
} from './utilSchemas.js';

export const WatermarkSchema = z.object({
  url: z.string().optional(),
  enabled: z.boolean(),
  position: z
    .union([
      z.literal('top-left'),
      z.literal('top-right'),
      z.literal('bottom-left'),
      z.literal('bottom-right'),
    ])
    .default('bottom-right'),
  width: z.number().positive(),
  verticalMargin: z.number().min(0).max(100),
  horizontalMargin: z.number().min(0).max(100),
  duration: z.number().min(0).default(0),
  fixedSize: z.boolean().optional(),
  animated: z.boolean().optional(),
  opacity: z.number().min(0).max(100).int().optional().catch(100).default(100),
  fadeConfig: z
    .array(
      z.object({
        programType: ContentProgramTypeSchema.optional().catch(undefined),
        // Encodes on/off period of displaying the watermark in mins.
        // e.g. a 5m period fades in the watermark every 5th min and displays it
        // for 5 mins.
        periodMins: z.number().positive().min(1),
        // If true, the watermark will fade in immediately on channel stream start.
        // If false, the watermark will start not visible and fade in after periodMins.
        leadingEdge: z.boolean().optional().catch(true),
      }),
    )
    .optional(),
});

/**
 * The watermark as accepted from a client.
 *
 * Same split as StrictChannelIconSchema: identical handling of a *missing*
 * field, validation failure instead of silent substitution for an *invalid*
 * one. The `.catch()` calls in WatermarkSchema above are kept because that
 * schema also sits on channel responses, which are serialized from an
 * unvalidated JSON column.
 *
 * What they were hiding:
 * - `opacity: 150`, `-10`, `50.5` or `"50"` was stored as 100, fully opaque.
 * - `fadeConfig[].programType: "movies"` (not a ContentProgramType) became
 *   undefined, which means "no restriction" — so a fade rule the user scoped
 *   to one program type silently applied to every program on the channel.
 * - `fadeConfig[].leadingEdge: "false"`, as a form serialiser would send it,
 *   became true, the opposite of what was asked for.
 */
export const StrictWatermarkSchema = WatermarkSchema.extend({
  opacity: z.number().min(0).max(100).int().optional().default(100),
  fadeConfig: z
    .array(
      z.object({
        programType: ContentProgramTypeSchema.optional(),
        periodMins: z.number().positive().min(1),
        leadingEdge: z.boolean().optional(),
      }),
    )
    .optional(),
});

export const FillerCollectionSchema = z.object({
  id: z.string(),
  weight: z.number(),
  cooldownSeconds: z.number(),
});

export const ChannelOfflineSchema = z.object({
  picture: z.string().optional(),
  soundtrack: z.string().optional(),
  mode: z.union([z.literal('pic'), z.literal('clip')]),
});

export const ChannelTranscodingOptionsSchema = z.object({
  targetResolution: ResolutionSchema.optional(),
  videoBitrate: z.number().optional(),
  videoBufferSize: z.number().optional(),
});

export const HlsChannelStreamMode = 'hls';
export const HlsConcatChannelStreamMode = 'hls_concat';
export const HlsSlowerChannelStreamMode = 'hls_slower';
export const HlsSlowerConcatChannelStreamMode = 'hls_slower_concat';
export const MpegTsChannelStreamMode = 'mpegts';
export const MpegTsConcatChannelStreamMode = 'mpegts_concat';
export const HlsDirectStreamMode = 'hls_direct';
export const HlsDirectConcatStreamMode = 'hls_direct_concat';
export const HlsDirectV2StreamMode = 'hls_direct_v2';
export const HlsDirectV2ConcatStreamMode = 'hls_direct_v2_concat';
export const EtvNextStreamMode = 'etv_next';
export const EtvNextConcatStreamMode = 'etv_next_concat';

export const ChannelStreamMode = {
  Hls: HlsChannelStreamMode,
  HlsSlower: HlsSlowerChannelStreamMode,
  MpegTs: MpegTsChannelStreamMode,
  HlsDirect: HlsDirectStreamMode,
  HlsDirectV2: HlsDirectV2StreamMode,
} as const;

export const ChannelConcatStreamMode = {
  Hls: HlsConcatChannelStreamMode,
  HlsSlower: HlsSlowerConcatChannelStreamMode,
  MpegTs: MpegTsConcatChannelStreamMode,
  HlsDirect: HlsDirectConcatStreamMode,
  HlsDirectV2: HlsDirectV2ConcatStreamMode,
} as const;

export const ChannelStreamModes = [
  ChannelStreamMode.Hls,
  ChannelStreamMode.HlsSlower,
  ChannelStreamMode.MpegTs,
  ChannelStreamMode.HlsDirect,
  ChannelStreamMode.HlsDirectV2,
] as const;

export const ChannelConcatStreamModes = [
  ChannelConcatStreamMode.Hls,
  ChannelConcatStreamMode.HlsSlower,
  ChannelConcatStreamMode.MpegTs,
  ChannelConcatStreamMode.HlsDirect,
  ChannelConcatStreamMode.HlsDirectV2,
] as const;

export type ChannelStreamMode = TupleToUnion<typeof ChannelStreamModes>;
export const ChannelStreamModeSchema = z.enum(ChannelStreamModes);

export type ChannelConcatStreamMode = TupleToUnion<
  typeof ChannelConcatStreamModes
>;
export const ChannelConcatStreamModeSchema = z.enum(ChannelConcatStreamModes);

/**
 * Stream modes a running session can have, as opposed to the modes a channel
 * can be saved as. `etv_next` is a backend the feature flag routes to, not a
 * setting, so it appears in session keys and stream URLs but never on a
 * channel or in the database.
 */
export const SessionStreamModes = [
  ...ChannelStreamModes,
  EtvNextStreamMode,
] as const;

export const SessionConcatStreamModes = [
  ...ChannelConcatStreamModes,
  EtvNextConcatStreamMode,
] as const;

export type SessionStreamMode = TupleToUnion<typeof SessionStreamModes>;
export const SessionStreamModeSchema = z.enum(SessionStreamModes);

export type SessionConcatStreamMode = TupleToUnion<
  typeof SessionConcatStreamModes
>;
export const SessionConcatStreamModeSchema = z.enum(SessionConcatStreamModes);

export const StreamConnectionDetailsSchema = z.object({
  ip: z.ipv4().or(z.ipv6()),
  userAgent: z.string().optional(),
  lastHeartbeat: z.number().nonnegative().optional(),
  lastHeartbeatStr: z.iso.datetime({ offset: true }).optional(),
});

export const ChannelSessionSchema = z.object({
  type: z.enum([...SessionStreamModes, ...SessionConcatStreamModes]),
  state: z.string(),
  numConnections: z.number().nonnegative(),
  connections: z.array(StreamConnectionDetailsSchema),
});

/**
 * What an alternate adds to the channel while it is showing: its thumbnail, its
 * watermark, its guide blocks. Each is present only where the alternate has one
 * of its own (a thumbnail set, a watermark or guide blocks switched on); where
 * it has none the channel's own carries on. The channel's own settings are
 * never replaced, so they stay editable all year.
 */
export const ChannelAlternateOverlaySchema = z.object({
  icon: ChannelIconSchema.optional(),
  watermark: WatermarkSchema.optional(),
  guideBlocks: GuideBlocksSchema.optional(),
});

export const ChannelSchema = z.object({
  disableFillerOverlay: z.boolean(),
  duration: z.number(),
  fallback: z.array(ProgramSchema).optional(),
  fillerCollections: z.array(FillerCollectionSchema).optional(),
  fillerRepeatCooldown: z.number().optional(),
  groupTitle: z.string(),
  guideFlexTitle: z.string().optional(),
  guideMinimumDuration: z.number(),
  // Long blocks in the guide instead of one box per programme; see
  // GuideBlocksSchema.
  guideBlocks: GuideBlocksSchema.optional(),
  icon: ChannelIconSchema,
  id: z.string(),
  name: z.string(),
  number: z.number(),
  offline: ChannelOfflineSchema,
  startTime: z.number(),
  stealth: z.boolean(),
  transcoding: ChannelTranscodingOptionsSchema.optional(),
  watermark: WatermarkSchema.optional(),
  adBreakConfig: AdBreakConfigSchema.optional(),
  // Makes the lineup a computed one (genre/decade/mix channels): rebuilt from
  // looked-up music video metadata, so it can't be hand-edited.
  musicRule: MusicChannelRuleSchema.optional(),
  // Shows the channel only for part of the year (Christmas channels, say).
  // Outside it the channel is hidden like a Stealth channel, without touching
  // the Stealth setting itself.
  visibilityWindow: VisibilityWindowSchema.optional(),
  // Read-only: whether the channel is hidden right now because today is
  // outside its visibilityWindow. Stealth is NOT changed by it.
  hiddenByDateRange: z.boolean().optional(),
  // Read-only: set on an ALTERNATE (alternate programming for another channel,
  // see the alternates API); such a channel is never listed or advertised.
  alternateOfChannelId: z.string().optional(),
  // Read-only: while an alternate is on this channel, the name it is shown
  // under in the guide, Plex and the playlist. `name` stays the channel's own.
  alternateName: z.string().optional(),
  // Read-only: on a MIRROR, the name it is shown under while the channel it
  // follows is shown under another (e.g. "Christmas Music Mix 2" for "Music Mix
  // 2" while "Music Mix" is showing as "Christmas Music Mix"). `name` stays its
  // own. Worked out by the server; see mirrorShownName.
  mirrorShownName: z.string().optional(),
  // Read-only: while an alternate is on the channel, what it adds (its
  // thumbnail, watermark and guide blocks). See ChannelAlternateOverlaySchema.
  alternateOverlay: ChannelAlternateOverlaySchema.optional(),
  // Read-only: set by creating a mirror (see CopyChannelSaveRequestSchema).
  // Present when this channel's lineup is managed as a shuffled mirror of
  // another channel.
  mirrorOfChannelId: z.uuid().optional(),
  onDemand: z.object({
    enabled: z.boolean(),
  }),
  programCount: z.number(),
  streamMode: ChannelStreamModeSchema,
  transcodeConfigId: z.uuid(),
  sessions: z.array(ChannelSessionSchema).optional(),
  // Deprecated: subtitles are chosen by stream selection profiles. These
  // are retained, unused, until the legacy settings are dropped.
  subtitlesEnabled: z.boolean(),

  /**
   * Routes this channel to the ErsatzTV next backend while the global feature
   * flag is off. The flag enrolls every channel on its own, so this only
   * decides anything when the flag is off. That is what lets a user move
   * channels over one at a time before flipping the flag for the rest.
   *
   * Defaulted rather than required so a client written before the field
   * existed can still save a channel.
   */
  useEtvNext: z.boolean().default(false),
  subtitlePreferences: z.array(SubtitlePreference).nonempty().optional(),
  // The channel's stream selection profile. null means the default profile.
  streamSelectionProfileId: z.uuid().nullable(),
});

// The write path validates strictly: a bad icon or watermark value is a 400,
// not a 200 that stored something else. The read path (ChannelSchema, used on
// channel responses) stays lenient so existing rows still serialize.
export const SaveableChannelSchema = ChannelSchema.omit({
  fallback: true, // Figure out how to update this
  programCount: true,
  transcoding: true,
  sessions: true,
  mirrorOfChannelId: true, // Read-only; only mirror creation sets it
  hiddenByDateRange: true, // Read-only; computed from visibilityWindow
  alternateOfChannelId: true, // Read-only; only the alternates API sets it
  alternateName: true, // Read-only; set while an alternate is on the channel
  mirrorShownName: true, // Read-only; worked out for a mirror by the server
  alternateOverlay: true, // Read-only; set while an alternate is on the channel
})
  .partial({
    onDemand: true,
    // Omitted leaves the assignment unchanged; null clears it.
    streamSelectionProfileId: true,
  })
  .extend({
    icon: StrictChannelIconSchema,
    watermark: StrictWatermarkSchema.optional(),
  });

// A missing startTime leaves the stored value unchanged. Server-computed
// rebases are exact and must survive saves of unrelated settings.
export const UpdateChannelRequestSchema = SaveableChannelSchema.partial({
  startTime: true,
});

export const NewChannelSaveRequestSchema = z.object({
  type: z.literal('new'),
  channel: SaveableChannelSchema,
});

export const CopyChannelSaveRequestSchema = z.object({
  type: z.literal('copy'),
  channelId: z.string().uuid(),
  // Copies the same programming pool as the source channel, but with its
  // own independently shuffled broadcast order -- so two channels can run
  // the same content without playing in lockstep.
  shuffle: z.boolean().optional(),
  // Makes the copy a live mirror of the source instead of a one-time
  // snapshot: same content, its own shuffled order, rebuilt automatically
  // whenever the source's lineup changes. Implies a shuffle.
  mirror: z.boolean().optional(),
});

export const CreateChannelRequestSchema = z.discriminatedUnion('type', [
  NewChannelSaveRequestSchema,
  CopyChannelSaveRequestSchema,
]);
