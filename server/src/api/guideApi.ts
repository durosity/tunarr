import { DateTimeRange } from '@/types/DateTimeRange.js';
import { GlobalScheduler } from '@/services/Scheduler.js';
import type { UpdateXmlTvTaskRequest } from '@/tasks/UpdateXmlTvTask.js';
import { UpdateXmlTvTask } from '@/tasks/UpdateXmlTvTask.js';
import type { RouterPluginCallback } from '@/types/serverType.js';
import { groupByUniq } from '@/util/index.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import { ChannelLineupSchema } from '@tunarr/types/schemas';
import { isNull } from 'lodash-es';
import { z } from 'zod/v4';

export const GUIDE_PROGRAM_FIELDS_NOTE =
  'Programs carry guide fields only. Actors, writers, directors, genres and ' +
  'studios are omitted from each program. Tags and artwork are empty, as are ' +
  "the show's and season's genres, actors and studios. " +
  'Fetch GET /api/programs/{id} for the full program.';

export const guideRouter: RouterPluginCallback = (fastify, _opts, done) => {
  const logger = LoggerFactory.child({
    caller: import.meta,
    className: 'GuideApi',
  });

  fastify.get(
    '/guide/status',
    {
      schema: {
        tags: ['Guide'],
      },
    },
    async (req, res) => {
      try {
        const s = await req.serverCtx.guideService.getStatus();
        return res.send(s);
      } catch (err) {
        logger.error(err, '%s', req.routeOptions.url);
        return res.status(500).send('error');
      }
    },
  );

  fastify.post(
    '/guide/refresh',
    {
      schema: {
        tags: ['Guide'],
        description:
          'Recalculates the TV guide and rewrites the XMLTV file. With a ' +
          'channelId only that channel is rebuilt, which is cheap and what ' +
          'you want after changing one channel. Without one, every channel ' +
          'is rebuilt, which is heavy and can briefly stall streams on ' +
          'other channels. A channel refresh waits for the rebuild to ' +
          'finish (200) unless wait is false; an all-channels refresh ' +
          'returns immediately (202) unless wait is true.',
        body: z
          .object({
            channelId: z.uuid().optional(),
            wait: z.boolean().optional(),
          })
          .nullish(),
        response: {
          200: z.object({
            scope: z.enum(['channel', 'all']),
            channelId: z.string().optional(),
            completed: z.literal(true),
          }),
          202: z.object({
            scope: z.enum(['channel', 'all']),
            channelId: z.string().optional(),
            completed: z.literal(false),
          }),
          404: z.object({ error: z.string() }),
        },
      },
    },
    async (req, res) => {
      const channelId = req.body?.channelId;
      if (
        channelId !== undefined &&
        !(await req.serverCtx.channelDB.channelExists(channelId))
      ) {
        return res.status(404).send({ error: 'Channel Not Found' });
      }

      const scope = channelId === undefined ? 'all' : 'channel';
      const wait = req.body?.wait ?? scope === 'channel';
      const job = GlobalScheduler.getScheduledJob(UpdateXmlTvTask.ID).runNow(
        true,
        {
          channelId,
          // A whole-guide refresh asked for by hand should really rebuild
          // everything, not trust what the staleness check thinks is fresh.
          force: channelId === undefined ? true : undefined,
        } satisfies UpdateXmlTvTaskRequest,
      );

      if (!wait) {
        job.catch((err) => logger.error(err, 'Error refreshing guide'));
        return res.status(202).send({ scope, channelId, completed: false });
      }

      await job;
      return res.status(200).send({ scope, channelId, completed: true });
    },
  );

  fastify.get(
    '/guide/debug',
    {
      schema: {
        tags: ['Debug'],
      },
    },
    async (req, res) => {
      try {
        const s = await req.serverCtx.guideService.get();
        return res.send(s);
      } catch (err) {
        logger.error(err, '%s', req.routeOptions.url);
        return res.status(500).send('error');
      }
    },
  );

  fastify.get(
    '/guide/channels',
    {
      schema: {
        description: `Returns the guide for every channel, keyed by channel ID. ${GUIDE_PROGRAM_FIELDS_NOTE}`,
        tags: ['Guide'],
        querystring: z.object({
          dateFrom: z.coerce.date(),
          dateTo: z.coerce.date(),
        }),
        response: {
          200: z.record(z.string(), ChannelLineupSchema),
          400: z.string(),
        },
      },
    },
    async (req, res) => {
      const range = DateTimeRange.create(req.query.dateFrom, req.query.dateTo);
      if (isNull(range)) {
        return res.status(400).send('Invalid date range');
      }

      const guideByChannel = groupByUniq(
        await req.serverCtx.guideService.getAllChannelGuides(range),
        (guide) => guide.id,
      );

      return res.send(guideByChannel);
    },
  );

  fastify.get(
    '/guide/channels/:id',
    {
      schema: {
        tags: ['Guide'],
        params: z.object({
          id: z.string(),
        }),
        querystring: z.object({
          dateFrom: z.string().pipe(z.coerce.date()),
          dateTo: z.string().pipe(z.coerce.date()),
        }),
      },
    },
    async (req, res) => {
      try {
        // TODO determine if these params are numbers or strings
        const dateFrom = req.query.dateFrom;
        const dateTo = req.query.dateTo;
        const lineup = await req.serverCtx.guideService.getChannelLineup(
          req.params.id,
          dateFrom,
          dateTo,
        );
        if (lineup == null) {
          return res.status(404).send('Channel not found in TV guide');
        } else {
          return res.send(lineup);
        }
      } catch (err) {
        logger.error(err, '%s', req.routeOptions.url);
        return res.status(500).send('error');
      }
    },
  );

  done();
};
