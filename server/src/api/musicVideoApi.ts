import { container } from '@/container.js';
import { MusicChannelRuleService, MusicRuleError } from '@/services/musicVideo/MusicChannelRuleService.js';
import { MusicVideoEnrichmentService } from '@/services/musicVideo/MusicVideoEnrichmentService.js';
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
  unmatchedSample: z.array(z.string()),
  progress: ProgressSchema,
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
    async (req, res) => res.status(202).send(enrichment().start(req.body ?? {})),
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
