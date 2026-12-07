/**
 * Route tests for `POST /channels/:id/skip`. The arithmetic is covered by
 * channelSkip.test.ts; this checks what the route does with it: moving the
 * start time, ending sessions, refreshing the guide for just that channel,
 * and what it does when parts of that fail.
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

vi.mock('../container.ts', async () => {
  const { ChannelLineupLock } = await import(
    '../services/ChannelLineupLock.ts'
  );
  const lock = new ChannelLineupLock();
  return { container: { get: () => lock } };
});

vi.mock('@/services/Scheduler.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/Scheduler.js')>();
  return {
    ...actual,
    GlobalScheduler: { getScheduledJob: () => ({ runNow }) },
  };
});

import { calculateStartTimeOffsets } from '../db/lineupUtil.ts';
import { channelsApi } from './channelsApi.js';

const uuid = '11111111-1111-4111-8111-111111111111';
const TEN_MIN = 600_000;

const items = [
  { type: 'content', id: 'a', durationMs: TEN_MIN },
  {
    type: 'content',
    id: 'ad',
    durationMs: TEN_MIN,
    fillerListId: 'ads',
    fillerType: 'break',
  },
  { type: 'content', id: 'c', durationMs: TEN_MIN },
];

describe('POST /channels/:id/skip', () => {
  let app: ReturnType<typeof Fastify>;
  let startTime: number;
  let schedule: unknown;
  let channelFound: boolean;
  let sessions: object[];

  const getChannel = vi.fn();
  const loadLineup = vi.fn();
  const updateChannelStartTime = vi.fn();
  const getAllSessionsForChannel = vi.fn();
  const endSessionInBackground = vi.fn();
  const getChannelGuide = vi.fn();

  beforeEach(async () => {
    // 20s into the first item.
    startTime = Date.now() - 20_000;
    schedule = undefined;
    channelFound = true;
    sessions = [{ id: 's1' }];

    getChannel.mockReset();
    getChannel.mockImplementation(async () =>
      channelFound
        ? { uuid, startTime, duration: 3 * TEN_MIN }
        : undefined,
    );
    loadLineup.mockReset();
    loadLineup.mockImplementation(async () => ({
      items,
      startTimeOffsets: calculateStartTimeOffsets(items as never),
      schedule,
    }));
    updateChannelStartTime.mockReset().mockResolvedValue(undefined);
    getAllSessionsForChannel.mockReset();
    getAllSessionsForChannel.mockImplementation(() => sessions);
    endSessionInBackground.mockReset().mockResolvedValue(undefined);
    getChannelGuide.mockReset().mockResolvedValue({ programs: [] });
    runNow.mockReset().mockResolvedValue(undefined);

    app = Fastify()
      .setValidatorCompiler(validatorCompiler)
      .setSerializerCompiler(serializerCompiler)
      .withTypeProvider<ZodTypeProvider>();
    app.decorateRequest('serverCtx', null);
    app.addHook('onRequest', (req, _res, done) => {
      (req as unknown as { serverCtx: unknown }).serverCtx = {
        channelDB: { getChannel, loadLineup, updateChannelStartTime },
        sessionManager: { getAllSessionsForChannel, endSessionInBackground },
        guideService: { getChannelGuide },
      };
      done();
    });
    await app.register(channelsApi);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  const skip = (payload?: object, id: string | number = uuid) =>
    app.inject({
      method: 'POST',
      url: `/channels/${id}/skip`,
      ...(payload ? { payload } : {}),
    });

  it('moves the start time back by what it skipped and lands on the next item', async () => {
    const res = await skip();

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.landedIndex).toBe(1);
    expect(body.skipped).toHaveLength(1);
    expect(body.skipped[0]).toMatchObject({ index: 0, id: 'a', filler: false });
    // About 10 minutes less the ~20s already played.
    expect(body.advancedMs).toBeGreaterThan(TEN_MIN - 22_000);
    expect(body.advancedMs).toBeLessThan(TEN_MIN - 19_000);
    expect(updateChannelStartTime).toHaveBeenCalledExactlyOnceWith(
      uuid,
      startTime - body.advancedMs,
    );
  });

  it('ends the channel\'s sessions so viewers move on, and says how many', async () => {
    sessions = [{ id: 's1' }, { id: 's2' }];

    const res = await skip();

    expect(res.json().sessionsEnded).toBe(2);
    expect(endSessionInBackground).toHaveBeenCalledTimes(2);
    expect(getAllSessionsForChannel).toHaveBeenCalledWith(uuid);
  });

  it('leaves sessions alone when told to', async () => {
    const res = await skip({ endSessions: false });

    expect(res.statusCode).toBe(200);
    expect(res.json().sessionsEnded).toBe(0);
    expect(endSessionInBackground).not.toHaveBeenCalled();
    // ...but still moves the channel on.
    expect(updateChannelStartTime).toHaveBeenCalledOnce();
  });

  it('refreshes the guide for just this channel', async () => {
    const res = await skip();

    expect(runNow).toHaveBeenCalledExactlyOnceWith(true, { channelId: uuid });
    expect(res.json().guideRefreshed).toBe(true);
  });

  it('honours count and skipFiller', async () => {
    expect((await skip({ count: 2 })).json().landedIndex).toBe(2);

    // Skipping the first item alone lands on the ad; skipFiller goes past it.
    const res = await skip({ skipFiller: true });
    expect(res.json().landedIndex).toBe(2);
    expect(res.json().skipped.map((s: { filler: boolean }) => s.filler)).toEqual([
      false,
      true,
    ]);
  });

  it('accepts a channel number as well as a UUID', async () => {
    const res = await skip(undefined, 3);

    expect(res.statusCode).toBe(200);
    expect(getChannel).toHaveBeenCalledWith(3);
    // Everything after that uses the UUID it resolved to.
    expect(updateChannelStartTime).toHaveBeenCalledWith(uuid, expect.any(Number));
  });

  it('still reports success if only the guide refresh fails', async () => {
    runNow.mockRejectedValue(new Error('guide exploded'));

    const res = await skip();

    expect(res.statusCode).toBe(200);
    expect(res.json().guideRefreshed).toBe(false);
    // The skip itself happened.
    expect(updateChannelStartTime).toHaveBeenCalledOnce();
  });

  it('404s an unknown channel without changing anything', async () => {
    channelFound = false;

    const res = await skip();

    expect(res.statusCode).toBe(404);
    expect(updateChannelStartTime).not.toHaveBeenCalled();
    expect(endSessionInBackground).not.toHaveBeenCalled();
  });

  it('refuses a time-slot channel, whose slots are tied to the clock', async () => {
    schedule = { type: 'time' };

    const res = await skip();

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/time-slot/);
    expect(updateChannelStartTime).not.toHaveBeenCalled();
    expect(endSessionInBackground).not.toHaveBeenCalled();
  });

  it('allows a random-slot channel', async () => {
    schedule = { type: 'random' };

    expect((await skip()).statusCode).toBe(200);
  });

  it('explains a count that is too large, changing nothing', async () => {
    const res = await skip({ count: 50 });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/count/);
    expect(updateChannelStartTime).not.toHaveBeenCalled();
    expect(endSessionInBackground).not.toHaveBeenCalled();
  });

  it('rejects a count that is not a positive whole number', async () => {
    expect((await skip({ count: 0 })).statusCode).toBe(400);
    expect((await skip({ count: 1.5 })).statusCode).toBe(400);
    expect(updateChannelStartTime).not.toHaveBeenCalled();
  });
});
