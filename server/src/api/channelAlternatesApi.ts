import { container } from '@/container.js';
import {
  AlternateError,
  ChannelAlternatesService,
} from '@/services/alternates/ChannelAlternatesService.js';
import type { RouterPluginAsyncCallback } from '@/types/serverType.js';
import { VisibilityWindowSchema } from '@tunarr/types/schemas';
import { z } from 'zod/v4';

const AlternateSchema = z.object({
  id: z.string().describe(
    "The alternate's own channel id. Edit its programming and properties with the ordinary channel pages.",
  ),
  name: z.string().describe('The name the channel has while this is showing.'),
  window: VisibilityWindowSchema,
  order: z.number().describe('Lower wins when dates overlap.'),
  active: z.boolean().describe('Whether it is on the channel right now.'),
});

const AlternatesResponseSchema = z.object({
  alternates: z.array(AlternateSchema),
  showing: z
    .object({ alternateId: z.string(), name: z.string() })
    .nullable()
    .describe('The alternate the channel is showing right now, if any.'),
});

const StartSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('copy') }),
  z.object({ type: z.literal('blank') }),
  z.object({ type: z.literal('mirror'), channelId: z.string() }),
  z.object({ type: z.literal('copyOf'), channelId: z.string() }),
]);

const ErrorSchema = z.object({ error: z.string() });

/**
 * Alternate programming: complete sets of programming that replace a channel's
 * own on certain dates of the year. See ChannelAlternatesService.
 */
export const channelAlternatesApi: RouterPluginAsyncCallback = async (
  fastify,
) => {
  const service = () => container.get(ChannelAlternatesService);

  fastify.get(
    '/channels/:id/alternates',
    {
      schema: {
        operationId: 'getChannelAlternates',
        tags: ['Channels'],
        summary: "List a channel's alternate programming",
        params: z.object({ id: z.string() }),
        response: { 200: AlternatesResponseSchema, 404: ErrorSchema },
      },
    },
    async (req, res) => {
      if (!(await req.serverCtx.channelDB.channelExists(req.params.id))) {
        return res.status(404).send({ error: 'Channel Not Found' });
      }
      return res.send({
        alternates: service().list(req.params.id),
        showing: service().activeFor(req.params.id),
      });
    },
  );

  fastify.post(
    '/channels/:id/alternates',
    {
      schema: {
        operationId: 'createChannelAlternate',
        tags: ['Channels'],
        summary: 'Add alternate programming to a channel',
        description:
          'Creates a hidden channel holding the alternate programming, started as a copy of the ' +
          "channel's own, blank, a shuffled mirror of another channel, or an independent copy of " +
          "another channel's programming (it keeps working if that channel is changed or deleted). Edit it with the " +
          'ordinary channel pages. It takes over the channel on its dates (every year, both end ' +
          'days included, and a range may cross New Year) and gives the channel back afterwards.',
        params: z.object({ id: z.string() }),
        body: z.object({
          name: z.string().min(1).describe('The name the channel has while this is showing.'),
          window: VisibilityWindowSchema,
          start: StartSchema,
        }),
        response: { 201: AlternateSchema, 400: ErrorSchema, 404: ErrorSchema },
      },
    },
    async (req, res) => {
      if (!(await req.serverCtx.channelDB.channelExists(req.params.id))) {
        return res.status(404).send({ error: 'Channel Not Found' });
      }
      try {
        const created = await service().create(req.params.id, req.body);
        return res.status(201).send(created);
      } catch (err) {
        if (err instanceof AlternateError) {
          return res.status(400).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  fastify.put(
    '/channels/:id/alternates/:alternateId',
    {
      schema: {
        operationId: 'updateChannelAlternate',
        tags: ['Channels'],
        summary: "Change an alternate's name, dates or priority",
        params: z.object({ id: z.string(), alternateId: z.string() }),
        body: z.object({
          name: z.string().min(1).optional(),
          window: VisibilityWindowSchema.optional(),
          order: z.number().int().optional(),
        }),
        response: { 200: AlternateSchema, 400: ErrorSchema },
      },
    },
    async (req, res) => {
      try {
        return res
          .status(200)
          .send(await service().update(req.params.id, req.params.alternateId, req.body));
      } catch (err) {
        if (err instanceof AlternateError) {
          return res.status(400).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  fastify.delete(
    '/channels/:id/alternates/:alternateId',
    {
      schema: {
        operationId: 'deleteChannelAlternate',
        tags: ['Channels'],
        summary: 'Delete an alternate',
        description:
          "If the channel is showing this alternate, it gets its own programming back first.",
        params: z.object({ id: z.string(), alternateId: z.string() }),
        response: { 200: z.object({ deleted: z.literal(true) }), 400: ErrorSchema },
      },
    },
    async (req, res) => {
      try {
        await service().remove(req.params.id, req.params.alternateId);
        return res.status(200).send({ deleted: true as const });
      } catch (err) {
        if (err instanceof AlternateError) {
          return res.status(400).send({ error: err.message });
        }
        throw err;
      }
    },
  );
};
