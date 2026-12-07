/**
 * Route tests for `POST /guide/refresh`.
 */
import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runNow = vi.hoisted(() => vi.fn());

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

vi.mock('@/services/Scheduler.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/Scheduler.js')>();
  return {
    ...actual,
    GlobalScheduler: { getScheduledJob: () => ({ runNow }) },
  };
});

import { guideRouter } from './guideApi.js';

const channelId = '11111111-1111-4111-8111-111111111111';

describe('POST /guide/refresh', () => {
  let app: ReturnType<typeof Fastify>;
  let exists: boolean;

  beforeEach(async () => {
    exists = true;
    runNow.mockReset().mockResolvedValue(undefined);

    app = Fastify()
      .setValidatorCompiler(validatorCompiler)
      .setSerializerCompiler(serializerCompiler)
      .withTypeProvider<ZodTypeProvider>();
    app.decorateRequest('serverCtx', null);
    app.addHook('onRequest', (req, _res, done) => {
      (req as unknown as { serverCtx: unknown }).serverCtx = {
        channelDB: { channelExists: async () => exists },
      };
      done();
    });
    await app.register(guideRouter);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('refreshes just one channel, and waits for it to finish', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/guide/refresh',
      payload: { channelId },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ scope: 'channel', channelId, completed: true });
    expect(runNow).toHaveBeenCalledExactlyOnceWith(true, {
      channelId,
      force: undefined,
    });
  });

  it('rebuilds everything, forced, without making the caller wait', async () => {
    // A whole-guide rebuild can take a long time; it must not hold the
    // request open.
    runNow.mockReturnValue(new Promise(() => {}));

    const res = await app.inject({ method: 'POST', url: '/guide/refresh' });

    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ scope: 'all', completed: false });
    expect(runNow).toHaveBeenCalledExactlyOnceWith(true, {
      channelId: undefined,
      force: true,
    });
  });

  it('can be asked to wait for a whole-guide rebuild', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/guide/refresh',
      payload: { wait: true },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ scope: 'all', completed: true });
  });

  it('can be asked not to wait for a channel refresh', async () => {
    runNow.mockReturnValue(new Promise(() => {}));

    const res = await app.inject({
      method: 'POST',
      url: '/guide/refresh',
      payload: { channelId, wait: false },
    });

    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ scope: 'channel', channelId, completed: false });
  });

  it('404s an unknown channel without refreshing anything', async () => {
    exists = false;

    const res = await app.inject({
      method: 'POST',
      url: '/guide/refresh',
      payload: { channelId },
    });

    expect(res.statusCode).toBe(404);
    expect(runNow).not.toHaveBeenCalled();
  });

  it('rejects a channelId that is not a UUID', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/guide/refresh',
      payload: { channelId: 'not-a-uuid' },
    });

    expect(res.statusCode).toBe(400);
    expect(runNow).not.toHaveBeenCalled();
  });
});
