import type { ServerContext } from '@/ServerContext.js';
import { globalOptions, serverOptions } from '@/globals.js';
import { isChannelHidden } from '@/services/channelVisibility.js';
import {
  emptyState,
  syncPlexChannels,
  type SyncResult,
} from '@/services/plex/plexChannelSync.js';
import { FileSyncStore } from '@/services/plex/plexChannelSyncStore.js';
import type { RouterPluginCallback } from '@/types/serverType.js';
import { LoggerFactory } from '@/util/logging/LoggerFactory.js';
import { z } from 'zod/v4';

const SourceBody = z.object({ mediaSourceId: z.string().optional() });

export const plexChannelSyncRouter: RouterPluginCallback = (
  fastify,
  _opts,
  done,
) => {
  const logger = LoggerFactory.child({
    caller: import.meta,
    className: 'PlexChannelSyncApi',
  });
  const store = () => new FileSyncStore(globalOptions().databaseDirectory);

  /** The Plex servers that get guide updates, or just the one asked for. */
  const sourcesFor = async (ctx: ServerContext, id?: string) =>
    (await ctx.mediaSourceDB.findByType('plex')).filter(
      (ms) => ms.sendGuideUpdates && (!id || ms.uuid === id),
    );

  const run = async (
    ctx: ServerContext,
    id: string | undefined,
    opts: { dryRun: boolean; exclude?: number[] },
  ) => {
    const channels = await ctx.channelDB.getAllChannels();
    const names = new Map(channels.map((c) => [c.number, c.name]));
    const label = (n: number) => ({ number: n, name: names.get(n) ?? '?' });
    const tunerNumbers = channels
      .filter((c) => !isChannelHidden(c))
      .map((c) => c.number);
    const out: Record<string, unknown>[] = [];
    for (const ms of await sourcesFor(ctx, id)) {
      try {
        const plex =
          await ctx.mediaSourceApiFactory.getPlexApiClientForMediaSource(
            ms,
          );
        const state = store().load(ms.uuid);
        const r: SyncResult = await syncPlexChannels({
          plex,
          tunerNumbers,
          tunarrPort: serverOptions().port,
          state,
          store: store(),
          sourceId: ms.uuid,
          dryRun: opts.dryRun,
          exclude: opts.exclude,
        });
        out.push({
          server: ms.name,
          mediaSourceId: ms.uuid,
          automatic: state.enabled,
          found: r.found,
          reason: r.reason,
          tickedInPlex: r.enabled.length,
          scannedByPlex: r.plexTuner.length,
          wouldAdd: r.plan?.added.map(label) ?? [],
          leftAlone: r.plan?.leftAlone.map((l) => ({ ...label(l.number), reason: l.reason })) ?? [],
          applied: r.applied,
          verified: r.verified,
          missingAfter: r.missingAfter,
          backup: r.backup,
        });
      } catch (err) {
        logger.error(err, 'Plex channel sync failed for %s', ms.name);
        out.push({ server: ms.name, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return out;
  };

  fastify.get(
    '/plex-sync',
    {
      schema: {
        tags: ['Plex'],
        description:
          "What adding Tunarr's channels to Plex would do. Read-only: it " +
          'changes nothing.',
      },
    },
    async (req, res) => res.send(await run(req.serverCtx, undefined, { dryRun: true })),
  );

  fastify.post(
    '/plex-sync/apply',
    {
      schema: {
        tags: ['Plex'],
        description:
          'Ticks and matches in Plex the channels it does not have yet. It ' +
          'only adds: anything already ticked stays, and the complete list ' +
          'is sent because Plex replaces its list on save. A copy of what ' +
          'was ticked is kept first. Channels in exclude are left out and ' +
          'never added by the automatic step either.',
        body: SourceBody.extend({
          exclude: z.array(z.number().int()).optional(),
          dryRun: z.boolean().optional(),
        }),
      },
    },
    async (req, res) =>
      res.send(
        await run(req.serverCtx, req.body.mediaSourceId, {
          dryRun: req.body.dryRun ?? false,
          exclude: req.body.exclude,
        }),
      ),
  );

  fastify.post(
    '/plex-sync/scan-library',
    {
      schema: {
        tags: ['Plex'],
        description:
          'Asks Plex to scan one of its libraries by name for new, moved and ' +
          'removed files (its "Scan Library Files"). Returns at once; the scan ' +
          'runs in Plex. Tunarr picks the changes up on its own next library ' +
          'scan.',
        body: SourceBody.extend({ library: z.string() }),
        response: {
          200: z.object({
            scanning: z.array(z.object({ server: z.string(), library: z.string() })),
          }),
          404: z.object({ error: z.string() }),
        },
      },
    },
    async (req, res) => {
      const scanning: { server: string; library: string }[] = [];
      for (const ms of await sourcesFor(req.serverCtx, req.body.mediaSourceId)) {
        const plex =
          await req.serverCtx.mediaSourceApiFactory.getPlexApiClientForMediaSource(
            ms,
          );
        const sections = (await plex.doGet<{
          MediaContainer?: { Directory?: { key: string; title: string }[] };
        }>({ url: '/library/sections' }))?.MediaContainer?.Directory;
        const hit = sections?.find(
          (d) => d.title.toLowerCase() === req.body.library.toLowerCase(),
        );
        if (hit) {
          await plex.scanLibrary(hit.key);
          scanning.push({ server: ms.name, library: hit.title });
        }
      }
      if (scanning.length === 0) {
        return res
          .status(404)
          .send({ error: `No Plex library called "${req.body.library}"` });
      }
      return res.send({ scanning });
    },
  );

  fastify.put(
    '/plex-sync/auto',
    {
      schema: {
        tags: ['Plex'],
        description:
          'Turns on or off adding new channels to Plex by itself after each ' +
          'guide update. Channels already in Plex, or left out on purpose, ' +
          'are never changed.',
        body: SourceBody.extend({ enabled: z.boolean() }),
      },
    },
    async (req, res) => {
      const sources = await sourcesFor(req.serverCtx, req.body.mediaSourceId);
      for (const ms of sources) {
        const state = { ...emptyState(), ...store().load(ms.uuid) };
        state.enabled = req.body.enabled;
        store().save(ms.uuid, state);
      }
      return res.send({ enabled: req.body.enabled, servers: sources.map((s) => s.name) });
    },
  );

  done();
};
