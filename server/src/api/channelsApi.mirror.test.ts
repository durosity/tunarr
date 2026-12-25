/**
 * Route tests for mirror channels: creating one (`POST /channels` with
 * `mirror: true`), the guard on editing a mirror's programming, and
 * `POST /channels/:id/reshuffle`.
 *
 * These exist because the repository-level tests call copyChannel directly
 * and so never see what the route does with a thrown error: Result.attemptAsync
 * wraps it, and an instanceof check on the wrapper silently turned a clean
 * 400 into a 500.
 */
import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/util/logging/LoggerFactory.js', () => {
  const stubLogger: Record<string, unknown> = {};
  stubLogger.error = () => {};
  stubLogger.warn = () => {};
  stubLogger.info = () => {};
  stubLogger.debug = () => {};
  stubLogger.trace = () => {};
  stubLogger.fatal = () => {};
  stubLogger.child = () => stubLogger;
  return {
    LoggerFactory: {
      child: () => stubLogger,
      root: stubLogger,
      get: () => stubLogger,
    },
    Logger: stubLogger,
  };
});

// What the stand-in alternates service reports: null, or the alternate a
// channel is showing. Set per test.
const alternatesState = vi.hoisted(() => ({
  showing: null as null | { alternateId: string; name: string },
  // How many times mirrors' names were brought up to date.
  reconciled: 0,
}));

vi.mock('../container.ts', async () => {
  const { ChannelLineupLock } = await import(
    '../services/ChannelLineupLock.ts'
  );
  const lock = new ChannelLineupLock();
  const alternates = {
    activeFor: () => alternatesState.showing,
    refresh: async () => [],
    propagate: async () => {},
    reconcileMirrorNames: async () => {
      alternatesState.reconciled++;
    },
    remove: async () => {},
    removeAllFor: async () => {},
  };
  return {
    container: {
      get: (token: { name?: string }) =>
        token?.name === 'ChannelAlternatesService' ? alternates : lock,
    },
  };
});

import { MirrorNotAllowedError } from '@/db/channel/BasicChannelRepository.js';
import { channelsApi } from './channelsApi.js';

const channelId = '11111111-1111-4111-8111-111111111111';

describe('mirror channel routes', () => {
  let app: ReturnType<typeof Fastify>;
  let exists: boolean;
  const copyChannel = vi.fn();
  const getChannel = vi.fn();
  const updateLineup = vi.fn();
  const reshuffleMirror = vi.fn();
  const changeMirrorSource = vi.fn();
  const regenerateCache = vi.fn();
  let existing: Set<string> | undefined;

  beforeEach(async () => {
    alternatesState.showing = null;
    alternatesState.reconciled = 0;
    exists = true;
    copyChannel.mockReset();
    getChannel.mockReset();
    updateLineup.mockReset();
    reshuffleMirror.mockReset();
    changeMirrorSource.mockReset();
    regenerateCache.mockReset();
    existing = undefined;

    app = Fastify()
      .setValidatorCompiler(validatorCompiler)
      .setSerializerCompiler(serializerCompiler)
      .withTypeProvider<ZodTypeProvider>();
    app.decorateRequest('serverCtx', null);
    app.addHook('onRequest', (req, _res, done) => {
      (req as unknown as { serverCtx: unknown }).serverCtx = {
        channelDB: {
          channelExists: async (id: string) =>
            existing ? existing.has(id) : exists,
          copyChannel,
          getChannel,
          updateLineup,
          reshuffleMirror,
          changeMirrorSource,
        },
        m3uService: { regenerateCache },
      };
      done();
    });
    await app.register(channelsApi);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('POST /channels (copy with mirror)', () => {
    it('asks for a mirror, passing the flag through to copyChannel', async () => {
      copyChannel.mockRejectedValue(new MirrorNotAllowedError('nope'));

      await app.inject({
        method: 'POST',
        url: '/channels',
        payload: { type: 'copy', channelId, mirror: true },
      });

      expect(copyChannel).toHaveBeenCalledExactlyOnceWith(
        channelId,
        undefined,
        true,
      );
    });

    it('answers 400 with the reason when the channel cannot be mirrored', async () => {
      copyChannel.mockRejectedValue(
        new MirrorNotAllowedError(
          'Cannot mirror a channel that is itself a mirror.',
        ),
      );

      const res = await app.inject({
        method: 'POST',
        url: '/channels',
        payload: { type: 'copy', channelId, mirror: true },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({
        error: 'Cannot mirror a channel that is itself a mirror.',
      });
    });

    it('still answers 500 for an unrelated failure', async () => {
      copyChannel.mockRejectedValue(new Error('disk on fire'));

      const res = await app.inject({
        method: 'POST',
        url: '/channels',
        payload: { type: 'copy', channelId, mirror: true },
      });

      expect(res.statusCode).toBe(500);
    });
  });

  describe('PUT /channels/:id/mirror-source', () => {
    const sourceId = '22222222-2222-4222-8222-222222222222';
    const put = (payload: object = { sourceChannelId: sourceId }, id = channelId) =>
      app.inject({ method: 'PUT', url: `/channels/${id}/mirror-source`, payload });

    it('points the mirror at the new source and rebuilds the playlist', async () => {
      changeMirrorSource.mockResolvedValue(undefined);

      const res = await put();

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ channelId, mirrorOfChannelId: sourceId });
      expect(changeMirrorSource).toHaveBeenCalledExactlyOnceWith(channelId, sourceId);
      // The mirror is now named after what it follows.
      expect(alternatesState.reconciled).toBe(1);
      expect(regenerateCache).toHaveBeenCalled();
    });

    it("shows the reason when it isn't allowed, and doesn't rebuild anything", async () => {
      changeMirrorSource.mockRejectedValue(
        new MirrorNotAllowedError('Cannot mirror a channel that is itself a mirror.'),
      );

      const res = await put();

      expect(res.statusCode).toBe(400);
      expect(res.json().error).toContain('itself a mirror');
      expect(regenerateCache).not.toHaveBeenCalled();
    });

    it('404s a channel that does not exist, and a source that does not', async () => {
      existing = new Set([sourceId]); // the mirror is unknown
      expect((await put()).statusCode).toBe(404);

      existing = new Set([channelId]); // the source is unknown
      const res = await put();
      expect(res.statusCode).toBe(404);
      expect(res.json().error).toContain('to follow');
      expect(changeMirrorSource).not.toHaveBeenCalled();
    });

    it('needs a source in the request', async () => {
      expect((await put({})).statusCode).toBe(400);
    });
  });

  describe('POST /channels/:id/programming on a mirror', () => {
    const body = { type: 'manual', lineup: [], append: false };

    it('rejects the edit and leaves the lineup alone', async () => {
      getChannel.mockResolvedValue({
        uuid: channelId,
        mirrorOfChannelId: '22222222-2222-4222-8222-222222222222',
      });

      const res = await app.inject({
        method: 'POST',
        url: `/channels/${channelId}/programming`,
        payload: body,
      });

      expect(res.statusCode).toBe(400);
      expect(res.body).toContain('mirror');
      expect(updateLineup).not.toHaveBeenCalled();
    });

    it('rejects an edit while an alternate is showing, and says where to edit instead', async () => {
      alternatesState.showing = { alternateId: 'alt', name: 'Christmas Comedy' };
      getChannel.mockResolvedValue({ uuid: channelId });

      const res = await app.inject({
        method: 'POST',
        url: `/channels/${channelId}/programming`,
        payload: body,
      });

      expect(res.statusCode).toBe(400);
      expect(res.body).toContain('Christmas Comedy');
      expect(res.body).toContain('Alternates');
      expect(updateLineup).not.toHaveBeenCalled();
    });

    it('rejects an edit to a rule-based channel too, pointing at the rule', async () => {
      getChannel.mockResolvedValue({
        uuid: channelId,
        musicRule: { decades: [1980] },
      });

      const res = await app.inject({
        method: 'POST',
        url: `/channels/${channelId}/programming`,
        payload: body,
      });

      expect(res.statusCode).toBe(400);
      expect(res.body).toContain('music rule');
      expect(updateLineup).not.toHaveBeenCalled();
    });

    it('still 404s an unknown channel', async () => {
      getChannel.mockResolvedValue(undefined);

      const res = await app.inject({
        method: 'POST',
        url: `/channels/${channelId}/programming`,
        payload: body,
      });

      expect(res.statusCode).toBe(404);
    });
  });

  describe('POST /channels/:id/reshuffle', () => {
    it('reshuffles a mirror', async () => {
      reshuffleMirror.mockResolvedValue(true);

      const res = await app.inject({
        method: 'POST',
        url: `/channels/${channelId}/reshuffle`,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ channelId });
      expect(reshuffleMirror).toHaveBeenCalledExactlyOnceWith(channelId);
    });

    it('answers 400 for a channel that is not a mirror', async () => {
      reshuffleMirror.mockResolvedValue(false);

      const res = await app.inject({
        method: 'POST',
        url: `/channels/${channelId}/reshuffle`,
      });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({
        error: 'Only a mirror channel can be reshuffled.',
      });
    });

    it('answers 404 for an unknown channel', async () => {
      exists = false;

      const res = await app.inject({
        method: 'POST',
        url: `/channels/${channelId}/reshuffle`,
      });

      expect(res.statusCode).toBe(404);
      expect(reshuffleMirror).not.toHaveBeenCalled();
    });
  });
});
