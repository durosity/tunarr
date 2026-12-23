/**
 * The HomeKit/Plex lineup is what Plex reads to know which channels exist, so
 * it must follow a channel's date range.
 */
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/util/logging/LoggerFactory.js', () => {
  const stubLogger: Record<string, unknown> = {};
  for (const level of ['error', 'warn', 'info', 'debug', 'trace', 'fatal']) {
    stubLogger[level] = () => {};
  }
  stubLogger.child = () => stubLogger;
  return { LoggerFactory: { child: () => stubLogger, root: stubLogger, get: () => stubLogger }, Logger: stubLogger };
});

import { HdhrApiRouter } from './hdhrApi.js';

const window = (startMonth: number, startDay: number, endMonth: number, endDay: number) => ({
  enabled: true,
  startMonth,
  startDay,
  endMonth,
  endDay,
});

describe('GET /lineup.json and date ranges', () => {
  let app: ReturnType<typeof Fastify>;
  let channels: object[];

  const today = new Date();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);

  beforeEach(async () => {
    app = Fastify();
    app.decorateRequest('serverCtx', null);
    app.addHook('onRequest', (req, _res, done) => {
      (req as unknown as { serverCtx: unknown }).serverCtx = {
        channelDB: { getAllChannels: async () => channels },
      };
      done();
    });
    await app.register(new HdhrApiRouter().router);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  const lineup = async () =>
    (await app.inject({ method: 'GET', url: '/lineup.json' })).json() as { GuideName: string }[];

  const ch = (number: number, name: string, over: object = {}) => ({
    uuid: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
    number,
    name,
    stealth: false,
    visibilityWindow: null,
    ...over,
  });

  it('lists a channel whose date range includes today and omits one whose range does not', async () => {
    channels = [
      ch(1, 'Plain'),
      // A one-day range that is tomorrow: today is outside it.
      ch(2, 'Not yet', { visibilityWindow: window(tomorrow.getMonth() + 1, tomorrow.getDate(), tomorrow.getMonth() + 1, tomorrow.getDate()) }),
      // The whole year: always inside.
      ch(3, 'All year', { visibilityWindow: window(1, 1, 12, 31) }),
      ch(4, 'Stealth', { stealth: true }),
    ];

    expect((await lineup()).map((c) => c.GuideName)).toEqual(['Plain', 'All year']);
  });

  it('lists a channel under its alternate\'s name while one is on it', async () => {
    channels = [
      ch(1, 'Music Mix', { alternateName: 'Christmas Music Mix' }),
      ch(2, 'Plain'),
    ];

    const entries = (await lineup()).map((c) => c.GuideName);

    expect(entries).toEqual(['Christmas Music Mix', 'Plain']);
  });

  it('a disabled date range does not hide the channel', async () => {
    channels = [
      ch(1, 'Off', { visibilityWindow: { ...window(tomorrow.getMonth() + 1, tomorrow.getDate(), tomorrow.getMonth() + 1, tomorrow.getDate()), enabled: false } }),
    ];

    expect((await lineup()).map((c) => c.GuideName)).toEqual(['Off']);
  });
});
