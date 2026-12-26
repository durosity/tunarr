import { container } from '@/container.js';
import { MusicChannelRuleService, MusicRuleError } from '@/services/musicVideo/MusicChannelRuleService.js';
import { MusicVideoTagService } from '@/services/musicVideo/MusicVideoTagService.js';
import { MusicVideoEnrichmentService } from '@/services/musicVideo/MusicVideoEnrichmentService.js';
import {
  MusicVideoReviewService,
  ReviewError,
} from '@/services/musicVideo/MusicVideoReviewService.js';
import { MusicGenreBucketSchema } from '@tunarr/types/schemas';
import type { RouterPluginAsyncCallback } from '@/types/serverType.js';
import { isNil } from 'lodash-es';
import { z } from 'zod/v4';

const ProgressSchema = z.object({
  running: z.boolean(),
  total: z.number(),
  processed: z.number(),
  matched: z.number(),
  unmatched: z.number(),
  unparseable: z.number(),
  crossChecked: z.number(),
  deferred: z.number(),
  pausedUntil: z.number().optional(),
  startedAt: z.number().optional(),
  finishedAt: z.number().optional(),
  error: z.string().optional(),
  stopped: z.boolean().optional(),
});

const ReportSchema = z.object({
  files: z.number(),
  matched: z.number(),
  unmatched: z.number(),
  unparseable: z.number(),
  pending: z.number(),
  decades: z.record(z.string(), z.number()),
  genres: z.record(z.string(), z.number()),
  christmas: z.number(),
  years: z.record(z.string(), z.number()),
  overridden: z.number(),
  unmatchedSample: z.array(z.string()),
  progress: ProgressSchema,
});

const ReviewItemSchema = z.object({
  fileKey: z.string(),
  fileName: z.string(),
  artist: z.string().nullable(),
  title: z.string().nullable(),
  lookedUp: z.boolean(),
  status: z.enum(['matched', 'unmatched', 'unparseable']).nullable(),
  yearItunes: z.number().nullable(),
  yearMusicbrainz: z.number().nullable(),
  year: z.number().nullable(),
  yearBasis: z
    .enum([
      'override',
      'tagged',
      'agreed',
      'disputed',
      'unconfirmed',
      'pending',
      'none',
    ])
    .nullable(),
  /** What the file's own tags say (null: not read, or no such tag). */
  yearTag: z.number().nullable(),
  tagGenres: z.array(z.string()).nullable(),
  live: z.boolean().nullable(),
  genres: z.array(z.object({ genre: z.string(), votes: z.number() })),
  buckets: z.array(MusicGenreBucketSchema),
  christmas: z.boolean(),
  overrideYear: z.number().nullable(),
  overrideGenres: z.array(MusicGenreBucketSchema).nullable(),
  overrideChristmas: z.boolean().nullable(),
  needsAttention: z.boolean(),
});

// A query string repeats a key to make a list (?pathIncludes=a&pathIncludes=b),
// and gives a bare string when it appears once.
const stringList = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) => (v === undefined ? undefined : [v].flat()));

function mergeLists(
  a: string[] | undefined,
  b: string[] | undefined,
): string[] | undefined {
  return a || b ? [...(a ?? []), ...(b ?? [])] : undefined;
}

export const musicVideoApi: RouterPluginAsyncCallback = async (fastify) => {
  const enrichment = () => container.get(MusicVideoEnrichmentService);

  fastify.get(
    '/music-videos/enrichment',
    {
      schema: {
        tags: ['Music Videos'],
        description:
          'How much of the music video library has had its year and genres looked up, ' +
          'what that came to by decade and genre, a sample of what found nothing, and ' +
          'the state of any lookup in progress. The path filters narrow it to the ' +
          'videos you care about (for example a "Normal" folder, leaving out recordings).',
        // Some clients write a list as `key[]=a&key[]=b`, others as a
        // repeated `key=a&key=b`; both are accepted.
        querystring: z.object({
          pathIncludes: stringList,
          'pathIncludes[]': stringList,
          pathExcludes: stringList,
          'pathExcludes[]': stringList,
        }),
        response: { 200: ReportSchema },
      },
    },
    async (req, res) => {
      const q = req.query;
      return res.send(
        enrichment().report({
          pathIncludes: mergeLists(q.pathIncludes, q['pathIncludes[]']),
          pathExcludes: mergeLists(q.pathExcludes, q['pathExcludes[]']),
        }),
      );
    },
  );

  fastify.post(
    '/music-videos/enrichment',
    {
      schema: {
        tags: ['Music Videos'],
        description:
          'Starts looking up the year and genres of music videos that have not been ' +
          'looked up yet, in the background (about 3.5 seconds per video, to stay ' +
          'within the catalogue\'s rate limit). Returns at once; follow it with GET. ' +
          'Safe to repeat: finished videos are skipped, so it resumes after a stop or ' +
          'a restart and picks up new videos. When it finishes, rule-based channels are rebuilt.',
        body: z
          .object({
            pathIncludes: z.array(z.string()).optional(),
            pathExcludes: z.array(z.string()).optional(),
            retryUnmatched: z.boolean().optional(),
          })
          .nullish(),
        response: {
          202: z.object({ started: z.boolean(), total: z.number() }),
        },
      },
    },
    async (req, res) => {
      // What the files say comes first: it decides what is left to look up.
      await container.get(MusicVideoTagService).sync(req.body ?? {});
      return res.status(202).send(enrichment().start(req.body ?? {}));
    },
  );

  fastify.post(
    '/music-videos/tags',
    {
      schema: {
        tags: ['Music Videos'],
        description:
          "Reads the music video files' own tags (artist, title, genres, year, " +
          'live) and stores them. Only files that are new or have changed since ' +
          'they were last read are opened. Done automatically on the routine ' +
          'check; this is for doing it now, after retagging a batch. Channels ' +
          'built from rules pick the result up when they are next rebuilt.',
        body: z
          .object({
            pathIncludes: z.array(z.string()).optional(),
            pathExcludes: z.array(z.string()).optional(),
          })
          .nullish(),
        response: {
          200: z.object({
            files: z.number(),
            read: z.number(),
            unchanged: z.number(),
            failed: z.number(),
            unreachable: z.number(),
          }),
        },
      },
    },
    async (req, res) =>
      res.send(await container.get(MusicVideoTagService).sync(req.body ?? {})),
  );

  fastify.delete(
    '/music-videos/enrichment',
    {
      schema: {
        tags: ['Music Videos'],
        description:
          'Stops a lookup in progress after the video it is on. What is done is kept.',
        response: { 200: z.object({ stopped: z.boolean() }) },
      },
    },
    async (_req, res) => res.send({ stopped: enrichment().stop() }),
  );

  fastify.get(
    '/music-videos/metadata',
    {
      schema: {
        tags: ['Music Videos'],
        description:
          'Music videos with what was looked up for each: the year each source gave, ' +
          'the year actually used and why, and the genre channels it is on. ' +
          'filter=unverified lists videos whose year is iTunes\'s but was not confirmed ' +
          'by MusicBrainz (the ones to check), noyear lists those with no year at ' +
          'all, attention (the default) is either of those or anything unmatched, ' +
          'overridden lists corrected ones and all lists everything. Use search to ' +
          'find a particular video.',
        querystring: z.object({
          search: z.string().optional(),
          filter: z
            .enum(['unverified', 'noyear', 'attention', 'overridden', 'all'])
            .optional(),
          limit: z.coerce.number().int().min(1).max(200).optional(),
          offset: z.coerce.number().int().min(0).optional(),
          pathIncludes: stringList,
          'pathIncludes[]': stringList,
          pathExcludes: stringList,
          'pathExcludes[]': stringList,
        }),
        response: {
          200: z.object({ total: z.number(), items: z.array(ReviewItemSchema) }),
        },
      },
    },
    async (req, res) => {
      const q = req.query;
      return res.send(
        container.get(MusicVideoReviewService).list({
          search: q.search,
          filter: q.filter,
          limit: q.limit,
          offset: q.offset,
          pathIncludes: mergeLists(q.pathIncludes, q['pathIncludes[]']),
          pathExcludes: mergeLists(q.pathExcludes, q['pathExcludes[]']),
        }),
      );
    },
  );

  fastify.put(
    '/music-videos/metadata',
    {
      schema: {
        tags: ['Music Videos'],
        description:
          'Corrects a music video by hand: its release year, which genre channels it ' +
          'is on, and/or whether it is a Christmas song. A correction wins over ' +
          'anything looked up and survives every future lookup. Omit a field to ' +
          'leave it alone; send null to clear a correction. Rule-based channels ' +
          'are rebuilt in the background so the change takes effect.',
        body: z.object({
          fileKey: z.string().min(1),
          overrideYear: z.number().int().min(1900).max(2100).nullable().optional(),
          overrideGenres: z.array(MusicGenreBucketSchema).nullable().optional(),
          overrideChristmas: z.boolean().nullable().optional(),
        }),
        response: {
          200: ReviewItemSchema,
          400: z.object({ error: z.string() }),
          404: z.object({ error: z.string() }),
        },
      },
    },
    async (req, res) => {
      const { fileKey, ...patch } = req.body;
      try {
        return res.send(
          container.get(MusicVideoReviewService).setOverride(fileKey, patch),
        );
      } catch (err) {
        if (err instanceof ReviewError) {
          return res
            .status(err.message.includes('nothing to change') ? 400 : 404)
            .send({ error: err.message });
        }
        throw err;
      }
    },
  );

  fastify.post(
    '/channels/:id/rebuild',
    {
      schema: {
        tags: ['Channels'],
        description:
          'Rebuilds a rule-based channel (a decade, genre or mix channel) from its ' +
          'rule and the looked-up music video metadata. The channel keeps its ' +
          'current order unless the matching videos changed or reshuffle is true.',
        params: z.object({ id: z.string() }),
        body: z.object({ reshuffle: z.boolean().optional() }).nullish(),
        response: {
          200: z.object({
            channelId: z.string(),
            matched: z.number(),
            changed: z.boolean(),
            note: z.string().optional(),
          }),
          400: z.object({ error: z.string() }),
          404: z.object({ error: z.string() }),
        },
      },
    },
    async (req, res) => {
      const channel = await req.serverCtx.channelDB.getChannel(req.params.id);
      if (isNil(channel)) {
        return res.status(404).send({ error: 'Channel Not Found' });
      }

      try {
        const result = await container
          .get(MusicChannelRuleService)
          .rebuildChannel(channel.uuid, { reshuffle: req.body?.reshuffle });
        return res.send(result);
      } catch (err) {
        if (err instanceof MusicRuleError) {
          return res.status(400).send({ error: err.message });
        }
        throw err;
      }
    },
  );
};
