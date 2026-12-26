/**
 * Route tests for the music video endpoints: the lookup job's start, stop
 * and report, and rebuilding a rule-based channel.
 */
import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const services = vi.hoisted(() => ({
  enrichment: {
    report: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  },
  rules: { rebuildChannel: vi.fn() },
  review: { list: vi.fn(), setOverride: vi.fn() },
}));

vi.mock('@/util/logging/LoggerFactory.js', () => {
  const stubLogger: Record<string, unknown> = {};
  for (const level of ['error', 'warn', 'info', 'debug', 'trace', 'fatal']) {
    stubLogger[level] = () => {};
  }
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

vi.mock('@/container.js', () => ({
  container: {
    get: (token: { name: string }) =>
      token.name === 'MusicVideoEnrichmentService'
        ? services.enrichment
        : token.name === 'MusicVideoReviewService'
          ? services.review
          : token.name === 'MusicVideoTagService'
            ? { sync: async () => ({ files: 0, read: 0, unchanged: 0, failed: 0, unreachable: 0 }) }
            : services.rules,
  },
}));

import { MusicRuleError } from '@/services/musicVideo/MusicChannelRuleService.js';
import { ReviewError } from '@/services/musicVideo/MusicVideoReviewService.js';
import { musicVideoApi } from './musicVideoApi.js';

const channelId = '11111111-1111-4111-8111-111111111111';

const emptyReport = {
  files: 0,
  matched: 0,
  unmatched: 0,
  unparseable: 0,
  pending: 0,
  decades: {},
  genres: {},
  christmas: 0,
  years: {},
  overridden: 0,
  unmatchedSample: [],
  progress: {
    running: false,
    total: 0,
    processed: 0,
    matched: 0,
    unmatched: 0,
    unparseable: 0,
    crossChecked: 0,
    deferred: 0,
  },
};

describe('music video routes', () => {
  let app: ReturnType<typeof Fastify>;
  const getChannel = vi.fn();

  beforeEach(async () => {
    Object.values(services.enrichment).forEach((f) => f.mockReset());
    services.rules.rebuildChannel.mockReset();
    services.review.list.mockReset();
    services.review.setOverride.mockReset();
    getChannel.mockReset().mockResolvedValue({ uuid: channelId });
    services.enrichment.report.mockReturnValue(emptyReport);
    services.enrichment.start.mockReturnValue({ started: true, total: 3 });
    services.enrichment.stop.mockReturnValue(true);

    app = Fastify()
      .setValidatorCompiler(validatorCompiler)
      .setSerializerCompiler(serializerCompiler)
      .withTypeProvider<ZodTypeProvider>();
    app.decorateRequest('serverCtx', null);
    app.addHook('onRequest', (req, _res, done) => {
      (req as unknown as { serverCtx: unknown }).serverCtx = {
        channelDB: { getChannel },
      };
      done();
    });
    await app.register(musicVideoApi);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('GET /music-videos/enrichment', () => {
    it('reports', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/music-videos/enrichment',
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().files).toBe(0);
    });

    it('turns a repeated query key into a list, and a single one into a one-item list', async () => {
      await app.inject({
        method: 'GET',
        url: '/music-videos/enrichment?pathIncludes=/Normal/&pathIncludes=/Other/&pathExcludes=/Channels/',
      });

      expect(services.enrichment.report).toHaveBeenCalledWith({
        pathIncludes: ['/Normal/', '/Other/'],
        pathExcludes: ['/Channels/'],
      });
    });

    it('also understands the bracketed form some clients send', async () => {
      await app.inject({
        method: 'GET',
        url: '/music-videos/enrichment?pathIncludes[]=/Normal/&pathIncludes[]=/Other/',
      });

      expect(services.enrichment.report).toHaveBeenCalledWith({
        pathIncludes: ['/Normal/', '/Other/'],
        pathExcludes: undefined,
      });
    });
  });

  describe('POST /music-videos/enrichment', () => {
    it('starts with no body at all', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/music-videos/enrichment',
      });

      expect(res.statusCode).toBe(202);
      expect(res.json()).toEqual({ started: true, total: 3 });
      expect(services.enrichment.start).toHaveBeenCalledWith({});
    });

    it('passes the options through', async () => {
      await app.inject({
        method: 'POST',
        url: '/music-videos/enrichment',
        payload: {
          pathIncludes: ['/Normal/'],
          pathExcludes: ['/Channels/'],
          retryUnmatched: true,
        },
      });

      expect(services.enrichment.start).toHaveBeenCalledWith({
        pathIncludes: ['/Normal/'],
        pathExcludes: ['/Channels/'],
        retryUnmatched: true,
      });
    });

    it('says so when one is already running', async () => {
      services.enrichment.start.mockReturnValue({ started: false, total: 40 });

      const res = await app.inject({
        method: 'POST',
        url: '/music-videos/enrichment',
      });

      expect(res.json()).toEqual({ started: false, total: 40 });
    });
  });

  describe('DELETE /music-videos/enrichment', () => {
    it('stops a running lookup', async () => {
      const res = await app.inject({
        method: 'DELETE',
        url: '/music-videos/enrichment',
      });

      expect(res.json()).toEqual({ stopped: true });
    });

    it('says when there was nothing to stop', async () => {
      services.enrichment.stop.mockReturnValue(false);

      const res = await app.inject({
        method: 'DELETE',
        url: '/music-videos/enrichment',
      });

      expect(res.json()).toEqual({ stopped: false });
    });
  });

  describe('POST /channels/:id/rebuild', () => {
    it('rebuilds with no body, keeping the order unless told otherwise', async () => {
      services.rules.rebuildChannel.mockResolvedValue({
        channelId,
        matched: 12,
        changed: true,
      });

      const res = await app.inject({
        method: 'POST',
        url: `/channels/${channelId}/rebuild`,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ channelId, matched: 12, changed: true });
      expect(services.rules.rebuildChannel).toHaveBeenCalledWith(channelId, {
        reshuffle: undefined,
      });
    });

    it('can be asked to reshuffle', async () => {
      services.rules.rebuildChannel.mockResolvedValue({
        channelId,
        matched: 12,
        changed: true,
      });

      await app.inject({
        method: 'POST',
        url: `/channels/${channelId}/rebuild`,
        payload: { reshuffle: true },
      });

      expect(services.rules.rebuildChannel).toHaveBeenCalledWith(channelId, {
        reshuffle: true,
      });
    });

    it('answers 400 with the reason when the channel has no usable rule', async () => {
      services.rules.rebuildChannel.mockRejectedValue(
        new MusicRuleError('This channel has no music rule to build from.'),
      );

      const res = await app.inject({
        method: 'POST',
        url: `/channels/${channelId}/rebuild`,
      });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({
        error: 'This channel has no music rule to build from.',
      });
    });

    it('404s an unknown channel', async () => {
      getChannel.mockResolvedValue(undefined);

      const res = await app.inject({
        method: 'POST',
        url: `/channels/${channelId}/rebuild`,
      });

      expect(res.statusCode).toBe(404);
      expect(services.rules.rebuildChannel).not.toHaveBeenCalled();
    });

    it('lets an unexpected failure through as a 500', async () => {
      services.rules.rebuildChannel.mockRejectedValue(new Error('disk on fire'));

      const res = await app.inject({
        method: 'POST',
        url: `/channels/${channelId}/rebuild`,
      });

      expect(res.statusCode).toBe(500);
    });
  });

  const item = {
    fileKey: 'beck - loser',
    fileName: 'Beck - Loser.mp4',
    artist: 'Beck',
    title: 'Loser',
    lookedUp: true,
    status: 'matched',
    yearItunes: 1993,
    yearMusicbrainz: 1984,
    year: null,
    yearBasis: 'disputed',
    yearTag: null,
    tagGenres: null,
    live: null,
    genres: [{ genre: 'Alternative', votes: 4 }],
    buckets: ['indie_alt'],
    christmas: false,
    overrideYear: null,
    overrideGenres: null,
    overrideChristmas: null,
    needsAttention: true,
  };

  describe('GET /music-videos/metadata', () => {
    it('lists, passing the search, filter, paging and folder filters through', async () => {
      services.review.list.mockReturnValue({ total: 1, items: [item] });

      const res = await app.inject({
        method: 'GET',
        url: '/music-videos/metadata?search=loser&filter=all&limit=20&offset=40&pathIncludes[]=/Normal/',
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().total).toBe(1);
      expect(services.review.list).toHaveBeenCalledWith({
        search: 'loser',
        filter: 'all',
        limit: 20,
        offset: 40,
        pathIncludes: ['/Normal/'],
        pathExcludes: undefined,
      });
    });

    it('accepts the unverified and noyear filters', async () => {
      services.review.list.mockReturnValue({ total: 0, items: [] });

      for (const filter of ['unverified', 'noyear', 'attention', 'overridden', 'all']) {
        const res = await app.inject({ method: 'GET', url: `/music-videos/metadata?filter=${filter}` });
        expect(res.statusCode).toBe(200);
        expect(services.review.list).toHaveBeenLastCalledWith(expect.objectContaining({ filter }));
      }
    });

    it('rejects a filter or page size it does not know', async () => {
      for (const url of [
        '/music-videos/metadata?filter=nonsense',
        '/music-videos/metadata?limit=5000',
        '/music-videos/metadata?offset=-1',
      ]) {
        const res = await app.inject({ method: 'GET', url });
        expect(res.statusCode).toBe(400);
      }
      expect(services.review.list).not.toHaveBeenCalled();
    });
  });

  describe('PUT /music-videos/metadata', () => {
    it('applies a correction and returns the video', async () => {
      services.review.setOverride.mockReturnValue({ ...item, year: 1993, yearBasis: 'override', overrideYear: 1993, needsAttention: false });

      const res = await app.inject({
        method: 'PUT',
        url: '/music-videos/metadata',
        payload: { fileKey: 'beck - loser', overrideYear: 1993 },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ year: 1993, overrideYear: 1993 });
      // The key is the identity, not part of the patch.
      expect(services.review.setOverride).toHaveBeenCalledWith('beck - loser', { overrideYear: 1993 });
    });

    it('null clears a correction and is passed on as null, not dropped', async () => {
      services.review.setOverride.mockReturnValue(item);

      await app.inject({
        method: 'PUT',
        url: '/music-videos/metadata',
        payload: { fileKey: 'beck - loser', overrideYear: null, overrideGenres: null },
      });

      expect(services.review.setOverride).toHaveBeenCalledWith('beck - loser', {
        overrideYear: null,
        overrideGenres: null,
      });
    });

    it('404s a video that is not in the library', async () => {
      services.review.setOverride.mockImplementation(() => {
        throw new ReviewError('That music video was not found in the library.');
      });

      const res = await app.inject({
        method: 'PUT',
        url: '/music-videos/metadata',
        payload: { fileKey: 'nope', overrideYear: 1990 },
      });

      expect(res.statusCode).toBe(404);
      expect(res.json().error).toMatch(/not found/);
    });

    it('400s a correction that changes nothing', async () => {
      services.review.setOverride.mockImplementation(() => {
        throw new ReviewError('There is nothing to change.');
      });

      const res = await app.inject({
        method: 'PUT',
        url: '/music-videos/metadata',
        payload: { fileKey: 'beck - loser' },
      });

      expect(res.statusCode).toBe(400);
    });

    it.each([
      [{ fileKey: 'x', overrideYear: 1800 }],
      [{ fileKey: 'x', overrideYear: 1990.5 }],
      [{ fileKey: 'x', overrideGenres: ['jazz'] }],
      [{ fileKey: '', overrideYear: 1990 }],
    ])('rejects an invalid correction %j without touching anything', async (payload) => {
      const res = await app.inject({ method: 'PUT', url: '/music-videos/metadata', payload });

      expect(res.statusCode).toBe(400);
      expect(services.review.setOverride).not.toHaveBeenCalled();
    });
  });
});
