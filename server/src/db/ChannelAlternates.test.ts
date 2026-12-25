import { eq } from 'drizzle-orm';
import { channelDisplayIcon, channelDisplayWatermark } from '@tunarr/shared/util';
import { Channel as ChannelTable } from './schema/Channel.ts';
import type { VisibilityWindow } from '@tunarr/types/schemas';
import {
  ChannelAlternatesService,
  type AlternateTransition,
} from '../services/alternates/ChannelAlternatesService.ts';
import { MusicChannelRuleService } from '../services/musicVideo/MusicChannelRuleService.ts';
import { isChannelHidden } from '../services/channelVisibility.ts';
import { ChannelAlternateStash } from './schema/ChannelAlternateStash.ts';
import { faker } from '@faker-js/faker';
import { SaveableChannel } from '@tunarr/types';
import tmp from 'tmp-promise';
import { copyPreMigratedDb } from '../testing/testDbFactory.ts';
import { mock } from 'ts-mockito';
import { v4 } from 'uuid';
import { test as baseTest, describe, expect } from 'vitest';
import { bootstrapTunarr } from '../bootstrap.ts';
import { globalOptions, setGlobalOptionsUnchecked } from '../globals.ts';
import { CacheImageService } from '../services/cacheImageService.ts';
import { ChannelLineupLock } from '../services/ChannelLineupLock.ts';
import { FileSystemService } from '../services/FileSystemService.ts';
import { LoggerFactory } from '../util/logging/LoggerFactory.ts';
import { ChannelDB } from './ChannelDB.ts';
import { ProgramConverter } from './converters/ProgramConverter.ts';
import { DBAccess } from './DBAccess.ts';
import type { IChannelDB } from './interfaces/IChannelDB.ts';
import { IProgramDB } from './interfaces/IProgramDB.ts';
import { BasicChannelRepository } from './channel/BasicChannelRepository.ts';
import { ChannelProgramRepository } from './channel/ChannelProgramRepository.ts';
import { LineupRepository } from './channel/LineupRepository.ts';
import { ChannelConfigRepository } from './channel/ChannelConfigRepository.ts';
import { ChannelReadOpsRepository } from './channel/ChannelReadOpsRepository.ts';
import type { Kysely } from 'kysely';
import type { DB } from './schema/db.ts';

type Fixture = {
  db: string;
  channelDb: IChannelDB;
  kysely: Kysely<DB>;
  defaultTranscodeConfigId: string;
};

const test = baseTest.extend<Fixture>({
  db: async ({}, use) => {
    const dbResult = await tmp.dir({ unsafeCleanup: true });
    await copyPreMigratedDb(dbResult.path);
    const opts = setGlobalOptionsUnchecked({
      database: dbResult.path,
      log_level: 'debug',
      verbose: 0,
    });
    await bootstrapTunarr(opts);
    await use(dbResult.path);
    const dbPath = `${dbResult.path}/db.db`;
    await DBAccess.instance.closeConnection(dbPath);
    await dbResult.cleanup();
  },
  kysely: async ({ db: _ }, use) => {
    await use(DBAccess.instance.db!);
  },
  channelDb: async ({ db: _ }, use) => {
    const dbAccess = DBAccess.instance;
    const mockWorkerPoolFactory = () =>
      ({
        submit: async (task: any) => {
          if (typeof task === 'function') return await task();
          return task;
        },
        queueTask: async (task: any) => ({ result: task }),
      }) as any;
    const mockMaterializeLineupCommand = { execute: async () => ({}) } as any;
    const mockMaterializeProgramsCommand = {
      execute: async (programs: any[]) =>
        programs.map((p: any) => ({ uuid: p.uuid, type: 'movie' })),
    } as any;
    const fileSystemService = new FileSystemService(globalOptions());
    const programConverter = new ProgramConverter(
      LoggerFactory.child({ className: ProgramConverter.name }),
      dbAccess.db!,
    );
    const lineupLock = new ChannelLineupLock();
    const lineupRepo = new LineupRepository(
      dbAccess.db!,
      dbAccess.drizzle!,
      fileSystemService,
      mockWorkerPoolFactory,
      mockMaterializeLineupCommand,
      mockMaterializeProgramsCommand,
      mock<IProgramDB>(),
      programConverter,
      lineupLock,
    );
    const channelReadOpsRepo = new ChannelReadOpsRepository(dbAccess.drizzle!);
    const basicChannelRepo = new BasicChannelRepository(
      dbAccess.db!,
      dbAccess.drizzle!,
      mock(CacheImageService),
      channelReadOpsRepo,
      lineupRepo,
      lineupLock,
    );
    const channelProgramRepo = new ChannelProgramRepository(
      dbAccess.db!,
      dbAccess.drizzle!,
    );
    const channelConfigRepo = new ChannelConfigRepository(dbAccess.db!);
    const channelDb = new ChannelDB(
      basicChannelRepo,
      channelProgramRepo,
      lineupRepo,
      channelConfigRepo,
      channelReadOpsRepo,
    );
    await use(channelDb);
  },
  defaultTranscodeConfigId: async ({ db: _ }, use) => {
    const dbAccess = DBAccess.instance;
    const config = await dbAccess
      .db!.selectFrom('transcodeConfig')
      .select('uuid')
      .where('isDefault', '=', 1)
      .executeTakeFirst();
    if (!config) throw new Error('Default transcode config not found');
    await use(config.uuid);
  },
});

function createSaveableChannel(
  transcodeConfigId: string,
  overrides?: Partial<SaveableChannel>,
): SaveableChannel {
  return {
    id: v4(),
    name: faker.company.name(),
    number: faker.number.int({ min: 1, max: 999 }),
    startTime: Date.now(),
    duration: 0,
    offline: { mode: 'pic' as const },
    guideMinimumDuration: 30000,
    icon: { path: '', width: 100, duration: 0, position: 'bottom-right' as const },
    disableFillerOverlay: false,
    groupTitle: '',
    stealth: false,
    streamMode: 'hls' as const,
    transcodeConfigId,
    subtitlesEnabled: false,
    ...overrides,
  };
}


const NORMAL = '/Volumes/Plex/Music Videos/Normal/';
const CHANNELS = '/Volumes/Plex/Music Videos/Channels/';

/** A music video as Plex would have it: a program plus its file path. */
async function addMusicVideo(
  kysely: Kysely<DB>,
  fileName: string,
  opts: { folder?: string; state?: 'ok' | 'missing'; withPath?: boolean } = {},
): Promise<string> {
  const uuid = v4();
  await kysely
    .insertInto('program')
    .values({
      uuid,
      title: fileName,
      type: 'other_video',
      duration: 200_000,
      sourceType: 'plex',
      externalSourceId: 'plex',
      externalKey: v4(),
      state: opts.state ?? 'ok',
      canonicalId: uuid,
    })
    .execute();
  await kysely
    .insertInto('programExternalId')
    .values({
      uuid: v4(),
      programUuid: uuid,
      sourceType: 'plex',
      externalKey: v4(),
      directFilePath:
        opts.withPath === false ? null : `${opts.folder ?? NORMAL}${fileName}`,
    })
    .execute();
  return uuid;
}

const linkedPrograms = async (kysely: Kysely<DB>, channelId: string) =>
  (
    await kysely
      .selectFrom('channelPrograms')
      .select('programUuid')
      .where('channelUuid', '=', channelId)
      .execute()
  )
    .map((r) => r.programUuid)
    .sort();

// ---------------------------------------------------------------------------

const win = (
  startMonth: number,
  startDay: number,
  endMonth: number,
  endDay: number,
  enabled = true,
): VisibilityWindow => ({ enabled, startMonth, startDay, endMonth, endDay });

const CHRISTMAS = win(12, 1, 12, 25);
const EASTER = win(4, 1, 4, 20);

/** A date in 2026 at a given time, in the clock's own zone. */
const at = (month: number, day: number, hour = 12, minute = 0) =>
  new Date(2026, month - 1, day, hour, minute);

const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

describe('ChannelAlternatesService', () => {
  const setup = async (
    channelDb: IChannelDB,
    kysely: Kysely<DB>,
    transcodeConfigId: string,
  ) => {
    const drizzle = DBAccess.instance.drizzle!;
    const rules = new MusicChannelRuleService(drizzle, channelDb as ChannelDB);
    const changes: AlternateTransition[][] = [];
    // Records the channels a self-rebuilding start was asked for.
    const freshStarts: string[] = [];
    const makeService = () => {
      const s = new ChannelAlternatesService(
        drizzle,
        channelDb,
        { regenerateCache: async () => {} } as never,
        rules,
      );
      s.startCyclesFresh = async (channelId) => {
        freshStarts.push(channelId);
      };
      s.afterChange = async (t) => {
        changes.push(t);
      };
      s.clock = () => at(7, 4); // a day when nothing applies, unless a test says
      return s;
    };
    const service = makeService();

    const videos = async (prefix: string, n: number) => {
      const ids: string[] = [];
      for (let i = 0; i < n; i++) {
        ids.push(await addMusicVideo(kysely, `${prefix} ${i}.mp4`));
      }
      return ids;
    };
    const itemsFor = (ids: string[]) =>
      ids.map((id) => ({ type: 'content' as const, id, durationMs: 200_000 }));

    const makeChannel = async (name: string, number: number, ids: string[]) => {
      const { channel } = await channelDb.saveChannel(
        createSaveableChannel(transcodeConfigId, { name, number }),
      );
      const items = itemsFor(ids);
      await channelDb.saveLineup(channel.uuid, { items });
      await channelDb.setChannelPrograms(channel.uuid, items);
      return channel.uuid;
    };

    /** An alternate holding `ids`, created on a day when it doesn't apply. */
    const makeAlternate = async (
      parent: string,
      name: string,
      window: VisibilityWindow,
      ids: string[],
    ) => {
      const alt = await service.create(parent, { name, window, start: { type: 'blank' } });
      const items = itemsFor(ids);
      await channelDb.saveLineup(alt.id, { items });
      await channelDb.setChannelPrograms(alt.id, items);
      await settle();
      return alt;
    };

    const idsOf = async (id: string) =>
      (await channelDb.loadLineup(id, true)).items.map((i) => (i.type === 'content' ? i.id : ''));
    const row = (id: string) =>
      kysely.selectFrom('channel').selectAll().where('uuid', '=', id).executeTakeFirstOrThrow();
    const stashRows = () => kysely.selectFrom('channelAlternateStash').selectAll().execute();
    // What the guide, Plex and the playlist show: the alternate's name while one
    // is on the channel, else the channel's own. (The channel's own `name` is
    // never replaced, so `row(id).name` is not what is shown.)
    const shown = async (id: string) => {
      const r = await row(id);
      return r.alternateName ?? r.name;
    };

    return { service, makeService, changes, freshStarts, videos, makeChannel, makeAlternate, idsOf, row, shown, stashRows, itemsFor, drizzle };
  };

  test('a channel keeps its own programming on days when no alternate applies', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, idsOf, row, changes, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const own = await videos('own', 3);
    const xmas = await videos('xmas', 2);
    const parent = await makeChannel('Comedy', 7, own);
    const alt = await makeAlternate(parent, 'Christmas Comedy', CHRISTMAS, xmas);

    expect(await service.refresh(at(7, 4))).toEqual([]);

    expect(await idsOf(parent)).toEqual(own);
    expect(await shown(parent)).toBe('Comedy');
    expect(service.list(parent).map((a) => [a.id, a.active])).toEqual([[alt.id, false]]);
    expect(changes).toEqual([]);
  });

  test('switches on its first day and back on the 26th, the channel keeping its identity throughout', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, idsOf, row, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const own = await videos('own', 3);
    const xmas = await videos('xmas', 2);
    const parent = await makeChannel('Comedy', 7, own);
    const alt = await makeAlternate(parent, 'Christmas Comedy', CHRISTMAS, xmas);
    const before = await row(parent);

    // The night before: nothing.
    expect(await service.refresh(at(11, 30, 23, 55))).toEqual([]);

    // Just after midnight on 1 December.
    const on = await service.refresh(at(12, 1, 0, 5));
    expect(on).toEqual([{ channelId: parent, from: null, to: alt.id }]);
    expect(await shown(parent)).toBe('Christmas Comedy');
    expect(await idsOf(parent)).toEqual(xmas);
    // The player and guide read the links, not the lineup file.
    expect(await linkedPrograms(kysely, parent)).toEqual([...xmas].sort());
    // Same channel as far as Plex is concerned.
    const during = await row(parent);
    expect([during.uuid, during.number]).toEqual([before.uuid, before.number]);
    expect(service.activeFor(parent)).toEqual({ alternateId: alt.id, name: 'Christmas Comedy' });

    // The last day runs to its final minute.
    expect(await service.refresh(at(12, 25, 23, 59))).toEqual([]);
    expect(await shown(parent)).toBe('Christmas Comedy');

    // And it is over at midnight.
    const off = await service.refresh(at(12, 26, 0, 1));
    expect(off).toEqual([{ channelId: parent, from: alt.id, to: null }]);
    expect(await shown(parent)).toBe('Comedy');
    expect(await idsOf(parent)).toEqual(own);
    expect(await linkedPrograms(kysely, parent)).toEqual([...own].sort());
    expect(service.activeFor(parent)).toBeNull();
  });

  test('puts the whole lineup back exactly, schedule settings included, and does not leave them on the alternate\'s', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const own = await videos('own', 3);
    const xmas = await videos('xmas', 2);
    const parent = await makeChannel('Comedy', 7, own);
    // Settings that only some channels have.
    await channelDb.saveLineup(parent, { scheduleSeed: [1, 2, 3], rebuildEachCycle: true });
    const strip = (l: object) => ({ ...l, lastUpdated: 0 });
    const original = strip(await channelDb.loadLineup(parent, true));
    const alt = await makeAlternate(parent, 'Christmas Comedy', CHRISTMAS, xmas);

    await service.refresh(at(12, 10));
    const showing = await channelDb.loadLineup(parent, true);
    expect(showing.rebuildEachCycle).toBeFalsy();
    expect(showing.scheduleSeed).toBeUndefined();

    await service.refresh(at(7, 4));

    expect(strip(await channelDb.loadLineup(parent, true))).toEqual(original);
    void alt;
  });

  test('several alternates: each applies on its own dates, and the original returns exactly in between', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, idsOf, row, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const own = await videos('own', 3);
    const xmas = await videos('xmas', 2);
    const egg = await videos('egg', 4);
    const parent = await makeChannel('Comedy', 7, own);
    const christmas = await makeAlternate(parent, 'Christmas Comedy', CHRISTMAS, xmas);
    const easter = await makeAlternate(parent, 'Easter Comedy', EASTER, egg);

    await service.refresh(at(12, 10));
    expect(await shown(parent)).toBe('Christmas Comedy');

    await service.refresh(at(4, 5));
    expect(await shown(parent)).toBe('Easter Comedy');
    expect(await idsOf(parent)).toEqual(egg);

    await service.refresh(at(7, 4));
    expect(await shown(parent)).toBe('Comedy');
    expect(await idsOf(parent)).toEqual(own); // its own, not either alternate's

    expect(service.list(parent).map((a) => a.id)).toEqual([christmas.id, easter.id]);
  });

  test('moving straight from one alternate to the next keeps the original safe', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, idsOf, row, stashRows, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const own = await videos('own', 3);
    const a = await videos('a', 2);
    const b = await videos('b', 2);
    const parent = await makeChannel('Comedy', 7, own);
    await makeAlternate(parent, 'Early', win(12, 1, 12, 10), a);
    await makeAlternate(parent, 'Late', win(12, 11, 12, 25), b);

    await service.refresh(at(12, 5));
    const moved = await service.refresh(at(12, 11)); // straight across, no gap
    expect(moved[0]).toMatchObject({ channelId: parent });
    expect(await shown(parent)).toBe('Late');
    expect(await stashRows()).toHaveLength(1); // still just the one original

    await service.refresh(at(12, 26));
    expect(await idsOf(parent)).toEqual(own);
    expect(await shown(parent)).toBe('Comedy');
  });

  test('when dates overlap the earlier one in the order wins, and changing the order changes the winner', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, row, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Comedy', 7, await videos('own', 2));
    const first = await makeAlternate(parent, 'Christmas', CHRISTMAS, await videos('x', 1));
    const second = await makeAlternate(parent, 'Promo', win(12, 10, 12, 31), await videos('p', 1));

    await service.refresh(at(12, 15));
    expect(await shown(parent)).toBe('Christmas');

    await service.update(parent, second.id, { order: -1 }); // now ahead of Christmas
    await service.refresh(at(12, 15));
    expect(await shown(parent)).toBe('Promo');
    void first;
  });

  test('a range across New Year', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, row, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Comedy', 7, await videos('own', 2));
    await makeAlternate(parent, 'Winter', win(12, 20, 1, 5), await videos('w', 1));

    await service.refresh(at(12, 31));
    expect(await shown(parent)).toBe('Winter');
    await service.refresh(at(1, 5, 23, 0));
    expect(await shown(parent)).toBe('Winter');
    await service.refresh(at(1, 6, 0, 1));
    expect(await shown(parent)).toBe('Comedy');
  });

  test('a switched-off alternate never applies', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, row, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Comedy', 7, await videos('own', 2));
    const alt = await makeAlternate(parent, 'Christmas', CHRISTMAS, await videos('x', 1));

    await service.refresh(at(12, 10));
    expect(await shown(parent)).toBe('Christmas');

    // Switching it off hands the channel back straight away.
    await service.update(parent, alt.id, { window: { ...CHRISTMAS, enabled: false } });
    await service.refresh(at(12, 10));
    expect(await shown(parent)).toBe('Comedy');
  });

  test('refreshing again changes nothing, and a fresh service after a restart agrees', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, makeService, videos, makeChannel, makeAlternate, changes } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Comedy', 7, await videos('own', 2));
    await makeAlternate(parent, 'Christmas', CHRISTMAS, await videos('x', 1));
    await service.refresh(at(12, 10));
    const count = changes.length;

    expect(await service.refresh(at(12, 10))).toEqual([]);
    expect(await makeService().refresh(at(12, 10))).toEqual([]); // "after a restart"

    expect(changes).toHaveLength(count);
  });

  test('an alternate with nothing in it does not blank the channel, and applies once it has something', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, idsOf, row, itemsFor, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const own = await videos('own', 3);
    const parent = await makeChannel('Comedy', 7, own);
    service.clock = () => at(12, 10); // inside its dates from the start
    const alt = await service.create(parent, { name: 'Christmas', window: CHRISTMAS, start: { type: 'blank' } });

    expect(await idsOf(parent)).toEqual(own); // not blanked
    expect(service.activeFor(parent)).toBeNull();

    // Now it is given content.
    const xmas = await videos('xmas', 2);
    await channelDb.saveLineup(alt.id, { items: itemsFor(xmas) });
    await settle();

    expect(await idsOf(parent)).toEqual(xmas);
    expect(await shown(parent)).toBe('Christmas');
  });

  test('edits to the alternate carry across to the channel while it is showing', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, idsOf, row, itemsFor, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Comedy', 7, await videos('own', 2));
    const xmas = await videos('xmas', 2);
    const alt = await makeAlternate(parent, 'Christmas', CHRISTMAS, xmas);
    await service.refresh(at(12, 10));
    service.clock = () => at(12, 10);

    const more = [...xmas, ...(await videos('more', 2))];
    await channelDb.saveLineup(alt.id, { items: itemsFor(more) });
    await settle();
    expect(await idsOf(parent)).toEqual(more);

    await service.update(parent, alt.id, { name: 'Christmas Comedy 2026' });
    expect(await shown(parent)).toBe('Christmas Comedy 2026');
  });

  test('edits to an alternate that is not showing leave the channel alone', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { videos, makeChannel, makeAlternate, idsOf, itemsFor } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const own = await videos('own', 2);
    const parent = await makeChannel('Comedy', 7, own);
    const alt = await makeAlternate(parent, 'Christmas', CHRISTMAS, await videos('x', 1));

    await channelDb.saveLineup(alt.id, { items: itemsFor(await videos('y', 3)) });
    await settle();

    expect(await idsOf(parent)).toEqual(own);
  });

  test('a switch a restart interrupted is finished, not abandoned', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, idsOf, row, drizzle, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const own = await videos('own', 3);
    const xmas = await videos('xmas', 2);
    const parent = await makeChannel('Comedy', 7, own);
    const alt = await makeAlternate(parent, 'Christmas', CHRISTMAS, xmas);

    // As if the process died after storing the original but before changing
    // the channel: the stored copy exists, marked as not yet applied.
    const original = await channelDb.loadLineup(parent, true);
    drizzle
      .insert(ChannelAlternateStash)
      .values({
        channelUuid: parent,
        alternateUuid: alt.id,
        status: 'applying',
        stash: { name: 'Comedy', icon: (await row(parent)).icon as never, musicRule: null, mirrorOfChannelId: null, adBreakConfig: null, lineup: original },
        appliedAt: 1,
      })
      .run();

    const result = await service.refresh(at(12, 10));

    expect(result).toHaveLength(1);
    expect(await shown(parent)).toBe('Christmas');
    expect(await idsOf(parent)).toEqual(xmas);
    // ...and the original is still the one stored, so it can still come back.
    await service.refresh(at(7, 4));
    expect(await idsOf(parent)).toEqual(own);
  });

  test('a restore a restart interrupted is finished too, and the original is not lost', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, idsOf, row, stashRows, drizzle, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const own = await videos('own', 3);
    const parent = await makeChannel('Comedy', 7, own);
    const alt = await makeAlternate(parent, 'Christmas', CHRISTMAS, await videos('xmas', 2));
    await service.refresh(at(12, 10));
    const [stash] = await stashRows();

    await service.refresh(at(7, 4)); // restored properly...
    // ...then put the stored copy back, as if it had not been deleted before
    // the crash. The channel itself is already whole.
    drizzle
      .insert(ChannelAlternateStash)
      .values({ channelUuid: parent, alternateUuid: alt.id, status: 'applying', stash: stash!.stash as never, appliedAt: 1 })
      .run();

    await service.refresh(at(7, 4));

    expect(await stashRows()).toEqual([]);
    expect(await idsOf(parent)).toEqual(own);
    expect(await shown(parent)).toBe('Comedy');
  });

  test('deleting the alternate the channel is showing gives the channel its own programming back', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, idsOf, row, stashRows, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const own = await videos('own', 3);
    const parent = await makeChannel('Comedy', 7, own);
    const alt = await makeAlternate(parent, 'Christmas', CHRISTMAS, await videos('x', 2));
    await service.refresh(at(12, 10));
    service.clock = () => at(12, 10);

    await service.remove(parent, alt.id);

    expect(await shown(parent)).toBe('Comedy');
    expect(await idsOf(parent)).toEqual(own);
    expect(await stashRows()).toEqual([]);
    expect(await channelDb.getChannel(alt.id)).toBeUndefined();
    expect(service.list(parent)).toEqual([]);
  });

  test('deleting an alternate that is not showing changes nothing else', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, idsOf } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const own = await videos('own', 3);
    const parent = await makeChannel('Comedy', 7, own);
    const alt = await makeAlternate(parent, 'Christmas', CHRISTMAS, await videos('x', 2));

    await service.remove(parent, alt.id);

    expect(await idsOf(parent)).toEqual(own);
    expect(await channelDb.getChannel(alt.id)).toBeUndefined();
  });

  test('alternates are never channels: not listed, not in the guide, never shown', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { videos, makeChannel, makeAlternate, row } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Comedy', 7, await videos('own', 2));
    const alt = await makeAlternate(parent, 'Christmas', CHRISTMAS, await videos('x', 1));

    expect((await channelDb.getAllChannels()).map((c) => c.uuid)).toEqual([parent]);
    expect(Object.keys(await channelDb.loadAllLineups())).toEqual([parent]);
    expect(Object.keys(await channelDb.loadAllLineupConfigs())).toEqual([parent]);
    expect(isChannelHidden(await row(alt.id))).toBe(true);
    // ...but it can still be fetched by id, which is how it is edited.
    expect((await channelDb.getChannel(alt.id))?.name).toBe('Christmas');
  });

  test('alternates take negative numbers, leaving the numbering of real channels alone', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { videos, makeChannel, makeAlternate, row } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Comedy', 7, await videos('own', 2));
    const a = await makeAlternate(parent, 'Christmas', CHRISTMAS, await videos('x', 1));
    const b = await makeAlternate(parent, 'Easter', EASTER, await videos('y', 1));

    expect((await row(a.id)).number).toBeLessThan(0);
    expect((await row(b.id)).number).toBeLessThan(0);
    expect((await row(a.id)).number).not.toBe((await row(b.id)).number);

    // A real new channel is numbered after the real ones, not after these.
    const copy = await channelDb.copyChannel(parent);
    expect(copy.channel.number).toBe(8);
  });

  test('refuses what makes no sense, with a reason', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Comedy', 7, await videos('own', 2));
    const alt = await makeAlternate(parent, 'Christmas', CHRISTMAS, await videos('x', 1));

    await expect(
      service.create(alt.id, { name: 'Nested', window: EASTER, start: { type: 'blank' } }),
    ).rejects.toThrow(/cannot have alternates/);
    await expect(
      service.create(parent, { name: 'Self', window: EASTER, start: { type: 'mirror', channelId: parent } }),
    ).rejects.toThrow(/cannot mirror itself/);
    await expect(
      service.create(parent, { name: 'Of an alternate', window: EASTER, start: { type: 'mirror', channelId: alt.id } }),
    ).rejects.toThrow(/ordinary channel/);
    await expect(
      service.create('no-such-channel', { name: 'X', window: EASTER, start: { type: 'blank' } }),
    ).rejects.toThrow(/does not exist/);

    // Once it is showing an alternate, "copy my programming" has nothing to copy.
    service.clock = () => at(12, 10);
    await service.refresh(at(12, 10));
    await expect(
      service.create(parent, { name: 'Copy', window: EASTER, start: { type: 'copy' } }),
    ).rejects.toThrow(/showing "Christmas"/);
  });

  test('a mirror has no alternates: it shuffles whatever its source is doing, so there is nothing to add', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const source = await makeChannel('Music Mix', 25, await videos('own', 3));
    const mirror = (await channelDb.copyChannel(source, false, true)).channel.uuid;

    for (const start of [{ type: 'blank' }, { type: 'copy' }, { type: 'copyOf', channelId: source }] as const) {
      await expect(
        service.create(mirror, { name: 'Christmas', window: CHRISTMAS, start }),
      ).rejects.toThrow(/is a mirror.*change which channel this one follows/);
    }
    expect(service.list(mirror)).toEqual([]);
  });

  test('a channel that is only a mirror for the time being, while showing a mirror alternate, can still have alternates', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, row } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Mix', 25, await videos('own', 2));
    const source = await makeChannel('Christmas', 29, await videos('xmas', 3));
    await service.create(parent, { name: 'Christmas Mix', window: CHRISTMAS, start: { type: 'mirror', channelId: source } });
    await settle();
    await service.refresh(at(12, 10));
    service.clock = () => at(12, 10);
    // Showing a mirror alternate, so it looks like a mirror right now...
    expect((await row(parent)).mirrorOfChannelId).toBe(source);

    // ...but it is not one on its own, so more alternates can be added.
    const easter = await service.create(parent, { name: 'Easter Mix', window: EASTER, start: { type: 'blank' } });

    expect(easter.name).toBe('Easter Mix');
    expect(service.list(parent)).toHaveLength(2);
  });

  describe("an alternate's thumbnail, watermark and guide blocks", () => {
    const icon = (path: string) => ({ path, width: 100, duration: 0, position: 'bottom-right' as const });
    const watermark = (url: string, enabled = true) => ({
      enabled, url, width: 10, verticalMargin: 1, horizontalMargin: 1, duration: 0, position: 'bottom-right' as const, opacity: 100,
    });
    const blocks = (title: string, enabled = true) => ({
      enabled, hours: 3, entries: [{ title, description: `${title} description` }],
    });
    const set = (drizzle: ReturnType<typeof DBAccess.instance.drizzle & object>, id: string, values: Record<string, unknown>) =>
      (drizzle as never as { update: (t: unknown) => { set: (v: unknown) => { where: (w: unknown) => { run: () => void } } } })
        .update(ChannelTable).set(values).where(eq(ChannelTable.uuid, id)).run();

    test('are shown while it is on, without replacing the channel\'s own, and the channel\'s own can still be edited', async ({
      db: _db, kysely, channelDb, defaultTranscodeConfigId,
    }) => {
      const { service, videos, makeChannel, makeAlternate, row, drizzle } = await setup(channelDb, kysely, defaultTranscodeConfigId);
      const parent = await makeChannel('Music Mix', 25, await videos('own', 3));
      set(drizzle as never, parent, { icon: icon('https://x/mix.png'), watermark: watermark('https://x/mix-wm.png'), guideBlocks: blocks('Mix') });
      const alt = await makeAlternate(parent, 'Christmas Mix', CHRISTMAS, await videos('xmas', 2));
      set(drizzle as never, alt.id, { icon: icon('https://x/xmas.png'), watermark: watermark('https://x/xmas-wm.png'), guideBlocks: blocks('Christmas') });

      await service.refresh(at(12, 10));

      const showing = await row(parent);
      // What is shown is the alternate's...
      expect(channelDisplayIcon(showing as never)?.path).toBe('https://x/xmas.png');
      expect(channelDisplayWatermark(showing as never)?.url).toBe('https://x/xmas-wm.png');
      expect(showing.alternateOverlay?.guideBlocks?.entries[0]?.title).toBe('Christmas');
      // ...and the channel's own is exactly as it was.
      expect(showing.icon.path).toBe('https://x/mix.png');
      expect(showing.watermark?.url).toBe('https://x/mix-wm.png');
      expect(showing.guideBlocks?.entries[0]?.title).toBe('Mix');

      // It can be edited all season...
      set(drizzle as never, parent, { icon: icon('https://x/mix2.png') });
      await service.refresh(at(12, 26));

      // ...and what was edited is what is there afterwards.
      const after = await row(parent);
      expect(after.alternateOverlay).toBeNull();
      expect(after.icon.path).toBe('https://x/mix2.png');
      expect(channelDisplayIcon(after as never)?.path).toBe('https://x/mix2.png');
      expect(channelDisplayWatermark(after as never)?.url).toBe('https://x/mix-wm.png');
    });

    test('an alternate with none of its own changes nothing about how the channel looks', async ({
      db: _db, kysely, channelDb, defaultTranscodeConfigId,
    }) => {
      const { service, videos, makeChannel, makeAlternate, row, drizzle } = await setup(channelDb, kysely, defaultTranscodeConfigId);
      const parent = await makeChannel('Music Mix', 25, await videos('own', 3));
      set(drizzle as never, parent, { icon: icon('https://x/mix.png'), watermark: watermark('https://x/mix-wm.png'), guideBlocks: blocks('Mix') });
      const alt = await makeAlternate(parent, 'Christmas Mix', CHRISTMAS, await videos('xmas', 2));
      // No thumbnail, a watermark that is switched off, guide blocks switched off.
      set(drizzle as never, alt.id, { icon: icon(''), watermark: watermark('https://x/unused.png', false), guideBlocks: blocks('Unused', false) });

      await service.refresh(at(12, 10));

      const showing = await row(parent);
      expect(showing.alternateOverlay).toBeNull();
      expect(channelDisplayIcon(showing as never)?.path).toBe('https://x/mix.png');
      expect(channelDisplayWatermark(showing as never)?.url).toBe('https://x/mix-wm.png');
    });

    test('an edit to the showing alternate reaches the channel at once', async ({
      db: _db, kysely, channelDb, defaultTranscodeConfigId,
    }) => {
      const { service, videos, makeChannel, makeAlternate, row, drizzle } = await setup(channelDb, kysely, defaultTranscodeConfigId);
      const parent = await makeChannel('Music Mix', 25, await videos('own', 3));
      const alt = await makeAlternate(parent, 'Christmas Mix', CHRISTMAS, await videos('xmas', 2));
      await service.refresh(at(12, 10));
      expect((await row(parent)).alternateOverlay).toBeNull();

      set(drizzle as never, alt.id, { icon: icon('https://x/xmas.png') });
      await service.propagate(alt.id);

      expect(channelDisplayIcon((await row(parent)) as never)?.path).toBe('https://x/xmas.png');
    });

    test('a switch made before thumbnails were left alone is converted: the channel\'s own is put back and the alternate\'s shown on top', async ({
      db: _db, kysely, channelDb, defaultTranscodeConfigId,
    }) => {
      const { service, videos, makeChannel, makeAlternate, row, drizzle } = await setup(channelDb, kysely, defaultTranscodeConfigId);
      const parent = await makeChannel('Music Mix', 25, await videos('own', 3));
      set(drizzle as never, parent, { icon: icon('https://x/mix.png') });
      const alt = await makeAlternate(parent, 'Christmas Mix', CHRISTMAS, await videos('xmas', 2));
      set(drizzle as never, alt.id, { icon: icon('https://x/xmas.png') });
      await service.refresh(at(12, 10));

      // Make it look like the old scheme: the channel's icon was replaced, and
      // the stored copy has the original and no marker.
      const d = drizzle as unknown as {
        select: () => { from: (t: unknown) => { where: (w: unknown) => { get: () => { stash: Record<string, unknown> } } } };
        update: (t: unknown) => { set: (v: unknown) => { where: (w: unknown) => { run: () => void } } };
      };
      const stash = d.select().from(ChannelAlternateStash).where(eq(ChannelAlternateStash.channelUuid, parent)).get().stash;
      const { displayOverlay: _drop, ...legacy } = stash;
      d.update(ChannelAlternateStash).set({ stash: legacy }).where(eq(ChannelAlternateStash.channelUuid, parent)).run();
      set(drizzle as never, parent, { icon: icon('https://x/xmas.png'), alternateOverlay: null });

      await service.refresh(at(12, 12));

      const converted = await row(parent);
      expect(converted.icon.path).toBe('https://x/mix.png');
      expect(converted.alternateOverlay?.icon?.path).toBe('https://x/xmas.png');

      await service.refresh(at(12, 26));
      expect((await row(parent)).icon.path).toBe('https://x/mix.png');
    });
  });

  describe("a mirror's name follows the name of the channel it follows", () => {
    test('is shown with the followed channel\'s name swapped in while an alternate is on it, and goes back', async ({
      db: _db, kysely, channelDb, defaultTranscodeConfigId,
    }) => {
      const { service, videos, makeChannel, makeAlternate, row, drizzle } = await setup(channelDb, kysely, defaultTranscodeConfigId);
      const parent = await makeChannel('Music Mix', 25, await videos('own', 3));
      await makeAlternate(parent, 'Christmas Music Mix', CHRISTMAS, await videos('xmas', 2));
      const mirror = (await channelDb.copyChannel(parent, false, true)).channel.uuid;
      (drizzle as never as { update: (t: unknown) => { set: (v: unknown) => { where: (w: unknown) => { run: () => void } } } })
        .update(ChannelTable).set({ name: 'Music Mix 2' }).where(eq(ChannelTable.uuid, mirror)).run();

      await service.refresh(at(12, 10));

      const inSeason = await row(mirror);
      expect(inSeason.mirrorShownName).toBe('Christmas Music Mix 2');
      expect(inSeason.name).toBe('Music Mix 2'); // its own is untouched

      await service.refresh(at(12, 26));

      expect((await row(mirror)).mirrorShownName).toBeNull();
      await channelDb.mirrorSyncIdle(parent);
    });

    test('a rename of the mirror, or of what it follows, is picked up', async ({
      db: _db, kysely, channelDb, defaultTranscodeConfigId,
    }) => {
      const { service, videos, makeChannel, makeAlternate, row, drizzle } = await setup(channelDb, kysely, defaultTranscodeConfigId);
      const parent = await makeChannel('Music Mix', 25, await videos('own', 3));
      await makeAlternate(parent, 'Christmas Music Mix', CHRISTMAS, await videos('xmas', 2));
      const mirror = (await channelDb.copyChannel(parent, false, true)).channel.uuid;
      const rename = (id: string, name: string) =>
        (drizzle as never as { update: (t: unknown) => { set: (v: unknown) => { where: (w: unknown) => { run: () => void } } } })
          .update(ChannelTable).set({ name }).where(eq(ChannelTable.uuid, id)).run();
      rename(mirror, 'Music Mix 2');
      await service.refresh(at(12, 10));

      rename(mirror, 'Music Mix 3');
      await service.reconcileMirrorNames();
      expect((await row(mirror)).mirrorShownName).toBe('Christmas Music Mix 3');

      // Renamed so it no longer mentions what it follows: back to its own.
      rename(mirror, 'Shuffle');
      await service.reconcileMirrorNames();
      expect((await row(mirror)).mirrorShownName).toBeNull();
      await channelDb.mirrorSyncIdle(parent);
    });

    test('an ordinary channel is never given one', async ({
      db: _db, kysely, channelDb, defaultTranscodeConfigId,
    }) => {
      const { service, videos, makeChannel, makeAlternate, row } = await setup(channelDb, kysely, defaultTranscodeConfigId);
      const parent = await makeChannel('Music Mix', 25, await videos('own', 3));
      await makeAlternate(parent, 'Christmas Music Mix', CHRISTMAS, await videos('xmas', 2));
      const other = await makeChannel('Music Mix Extra', 26, await videos('other', 2));

      await service.refresh(at(12, 10));

      expect((await row(other)).mirrorShownName).toBeNull();
      expect((await row(parent)).mirrorShownName).toBeNull();
    });

    test('a channel that is only a mirror because it is showing a mirror alternate is not treated as one', async ({
      db: _db, kysely, channelDb, defaultTranscodeConfigId,
    }) => {
      const { service, videos, makeChannel, row } = await setup(channelDb, kysely, defaultTranscodeConfigId);
      const parent = await makeChannel('Music Mix Two', 25, await videos('own', 2));
      const source = await makeChannel('Music Mix', 29, await videos('xmas', 3));
      await service.create(parent, { name: 'Christmas Music Mix', window: CHRISTMAS, start: { type: 'mirror', channelId: source } });
      await settle();

      await service.refresh(at(12, 10));

      const showing = await row(parent);
      expect(showing.mirrorOfChannelId).toBe(source); // looks like a mirror, for now
      expect(showing.alternateName).toBe('Christmas Music Mix'); // shown as its alternate
      expect(showing.mirrorShownName).toBeNull(); // and not given a mirror's name
    });
  });

  describe('a lineup that rebuilds itself is started afresh when it is switched in', () => {
    // A schedule that draws on the library, rebuilt a stretch at a time as the
    // guide moves on. It is built forward from when it was made, so one put in
    // place long after that would have to catch up.
    const rolling = {
      type: 'random',
      flexPreference: 'end',
      maxDays: 1,
      padMs: 0,
      padStyle: 'episode',
      slots: [
        { id: 'slot-1', type: 'flex', cooldownMs: 0, weight: 1, durationSpec: { type: 'fixed', durationMs: 60_000 } },
      ],
      randomDistribution: 'uniform',
      lockWeights: false,
    } as const;
    const makeRolling = async (channelDb: IChannelDB, channelId: string) => {
      const lineup = await channelDb.loadLineup(channelId);
      await channelDb.saveLineup(channelId, { items: lineup.items, schedule: rolling, rebuildEachCycle: true });
    };

    test("the alternate's, when it goes on, and the channel's own, when it comes back", async ({
      db: _db, kysely, channelDb, defaultTranscodeConfigId,
    }) => {
      const { service, freshStarts, videos, makeChannel, makeAlternate } = await setup(channelDb, kysely, defaultTranscodeConfigId);
      const parent = await makeChannel('Movie Mix', 51, await videos('own', 3));
      const alt = await makeAlternate(parent, 'Movie Mix Christmas', CHRISTMAS, await videos('xmas', 2));
      await makeRolling(channelDb, parent);
      await makeRolling(channelDb, alt.id);
      freshStarts.length = 0;

      await service.refresh(at(12, 10));
      expect(freshStarts).toEqual([parent]); // on: the alternate's schedule starts from now

      await service.refresh(at(12, 27));
      expect(freshStarts).toEqual([parent, parent]); // back: the channel's own starts from now
    });

    test('never for a fixed lineup, on or off', async ({
      db: _db, kysely, channelDb, defaultTranscodeConfigId,
    }) => {
      const { service, freshStarts, videos, makeChannel, makeAlternate } = await setup(channelDb, kysely, defaultTranscodeConfigId);
      const parent = await makeChannel('Music Mix', 25, await videos('own', 3));
      await makeAlternate(parent, 'Christmas Music Mix', CHRISTMAS, await videos('xmas', 2));
      freshStarts.length = 0;

      await service.refresh(at(12, 10));
      await service.refresh(at(12, 27));

      expect(freshStarts).toEqual([]);
    });

    test('a failure to start it afresh does not stop the switch', async ({
      db: _db, kysely, channelDb, defaultTranscodeConfigId,
    }) => {
      const { service, videos, makeChannel, makeAlternate, row } = await setup(channelDb, kysely, defaultTranscodeConfigId);
      const parent = await makeChannel('Movie Mix', 51, await videos('own', 3));
      const alt = await makeAlternate(parent, 'Movie Mix Christmas', CHRISTMAS, await videos('xmas', 2));
      await makeRolling(channelDb, alt.id);
      service.startCyclesFresh = async () => {
        throw new Error('boom');
      };

      await service.refresh(at(12, 10));

      expect((await row(parent)).alternateName).toBe('Movie Mix Christmas');
      expect(service.activeFor(parent)?.alternateId).toBe(alt.id);
    });

    test('only for the side that rebuilds itself', async ({
      db: _db, kysely, channelDb, defaultTranscodeConfigId,
    }) => {
      const { service, freshStarts, videos, makeChannel, makeAlternate } = await setup(channelDb, kysely, defaultTranscodeConfigId);
      const parent = await makeChannel('Movie Mix', 51, await videos('own', 3)); // fixed
      const alt = await makeAlternate(parent, 'Movie Mix Christmas', CHRISTMAS, await videos('xmas', 2));
      await makeRolling(channelDb, alt.id); // the alternate rebuilds itself
      freshStarts.length = 0;

      await service.refresh(at(12, 10));
      expect(freshStarts).toEqual([parent]);

      await service.refresh(at(12, 27));
      expect(freshStarts).toEqual([parent]); // the channel's own is fixed: nothing more
    });
  });

  test('an alternate belongs to one channel: another cannot change or delete it', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const one = await makeChannel('One', 7, await videos('a', 2));
    const two = await makeChannel('Two', 8, await videos('b', 2));
    const alt = await makeAlternate(one, 'Christmas', CHRISTMAS, await videos('x', 1));

    await expect(service.update(two, alt.id, { name: 'Hijacked' })).rejects.toThrow(/does not belong/);
    await expect(service.remove(two, alt.id)).rejects.toThrow(/does not belong/);
  });

  test('a mirror alternate makes the channel a mirror of the source for the season, then not', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, row, idsOf } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const own = await videos('own', 3);
    const xmasSource = await videos('xmas', 4);
    const parent = await makeChannel('Comedy', 7, own);
    const source = await makeChannel('Christmas Source', 8, xmasSource);

    const alt = await service.create(parent, {
      name: 'Christmas Comedy',
      window: CHRISTMAS,
      start: { type: 'mirror', channelId: source },
    });
    await settle();
    expect((await row(alt.id)).mirrorOfChannelId).toBe(source);

    await service.refresh(at(12, 10));
    expect((await row(parent)).mirrorOfChannelId).toBe(source);
    expect([...(await idsOf(parent))].sort()).toEqual([...xmasSource].sort());

    await service.refresh(at(12, 26));
    expect((await row(parent)).mirrorOfChannelId).toBeNull();
    expect(await idsOf(parent)).toEqual(own);
  });

  test('the channel\'s own name is never replaced: it stays editable all year and the alternate only changes what is shown', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, row, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Music Mix', 25, await videos('own', 2));
    await makeAlternate(parent, 'Christmas Music Mix', CHRISTMAS, await videos('x', 1));

    await service.refresh(at(12, 10));

    // Shown as the alternate, but the channel's own name is untouched.
    expect(await shown(parent)).toBe('Christmas Music Mix');
    expect((await row(parent)).name).toBe('Music Mix');
    expect((await row(parent)).alternateName).toBe('Christmas Music Mix');

    await service.refresh(at(12, 26));
    expect((await row(parent)).name).toBe('Music Mix');
    expect((await row(parent)).alternateName).toBeNull();
  });

  test('renaming the channel during the season sticks: the new name is what it has afterwards', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, row, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Music Mix', 25, await videos('own', 2));
    await makeAlternate(parent, 'Christmas Music Mix', CHRISTMAS, await videos('x', 1));
    await service.refresh(at(12, 10));

    // The person edits the channel's own name (in Properties) mid-season.
    await kysely.updateTable('channel').set({ name: 'All Music' }).where('uuid', '=', parent).execute();
    expect(await shown(parent)).toBe('Christmas Music Mix'); // still the alternate's on air

    await service.refresh(at(12, 26));

    expect((await row(parent)).name).toBe('All Music'); // not put back to 'Music Mix'
    expect(await shown(parent)).toBe('All Music');
  });

  test('renaming the alternate changes what is shown, and only that', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, row, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Music Mix', 25, await videos('own', 2));
    const alt = await makeAlternate(parent, 'Christmas Music Mix', CHRISTMAS, await videos('x', 1));
    await service.refresh(at(12, 10));
    service.clock = () => at(12, 10);

    await service.update(parent, alt.id, { name: 'Christmas Hits' });

    expect(await shown(parent)).toBe('Christmas Hits');
    expect((await row(parent)).name).toBe('Music Mix');
  });

  test('a switch made before names were left alone is converted: the real name comes back and the alternate\'s is shown', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId, 
  }) => {
    const { service, videos, makeChannel, makeAlternate, row, shown, idsOf, drizzle } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const own = await videos('own', 3);
    const xmas = await videos('xmas', 2);
    const parent = await makeChannel('Music Mix', 25, own);
    const alt = await makeAlternate(parent, 'Christmas Music Mix', CHRISTMAS, xmas);

    // The state the old behaviour left: the channel's name replaced by the
    // alternate's, the real one only in the stored copy (which has no marker).
    const original = await channelDb.loadLineup(parent, true);
    drizzle
      .insert(ChannelAlternateStash)
      .values({
        channelUuid: parent,
        alternateUuid: alt.id,
        status: 'active',
        stash: { name: 'Music Mix', icon: (await row(parent)).icon as never, musicRule: null, mirrorOfChannelId: null, adBreakConfig: null, lineup: original },
        appliedAt: 1,
      })
      .run();
    await kysely.updateTable('channel').set({ name: 'Christmas Music Mix' }).where('uuid', '=', parent).execute();

    await service.refresh(at(12, 10));

    expect((await row(parent)).name).toBe('Music Mix');
    expect(await shown(parent)).toBe('Christmas Music Mix');

    // ...and the rest of the season and the end of it behave as normal.
    await service.refresh(at(12, 26));
    expect((await row(parent)).name).toBe('Music Mix');
    expect(await shown(parent)).toBe('Music Mix');
    expect(await idsOf(parent)).toEqual(own);
  });

  test('a copy of a channel that is showing an alternate does not inherit the display name', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, row } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Music Mix', 25, await videos('own', 2));
    await makeAlternate(parent, 'Christmas Music Mix', CHRISTMAS, await videos('x', 1));
    await service.refresh(at(12, 10));

    const copy = await channelDb.copyChannel(parent);

    expect((await row(copy.channel.uuid)).alternateName).toBeNull();
  });

  test('a copy of another channel is independent: the source can be deleted and the alternate carries on', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, row, idsOf, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const own = await videos('own', 3);
    const xmas = await videos('xmas', 4);
    const parent = await makeChannel('Mix', 25, own);
    const source = await makeChannel('Christmas Music Videos', 29, xmas);

    const alt = await service.create(parent, {
      name: 'Christmas Music Mix',
      window: CHRISTMAS,
      start: { type: 'copyOf', channelId: source },
    });
    await settle();
    // Not a mirror, so nothing ties it to the source.
    expect((await row(alt.id)).mirrorOfChannelId).toBeNull();
    expect(await idsOf(alt.id)).toEqual(xmas);

    await service.refresh(at(12, 10));
    expect(await shown(parent)).toBe('Christmas Music Mix');
    expect(await idsOf(parent)).toEqual(xmas);

    // The source is deleted while the alternate is showing.
    await channelDb.deleteChannel(source);
    expect(await service.refresh(at(12, 11))).toEqual([]);
    expect(await idsOf(parent)).toEqual(xmas);
    expect(await linkedPrograms(kysely, parent)).toEqual([...xmas].sort());

    // And it still works for the next season, and the channel's own comes back.
    await service.refresh(at(12, 26));
    expect(await idsOf(parent)).toEqual(own);
    await service.refresh(at(12, 5));
    expect(await idsOf(parent)).toEqual(xmas);
    expect(await linkedPrograms(kysely, parent)).toEqual([...xmas].sort());
  });

  test('a mirror of the channel follows it into the alternate and back out again', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const own = await videos('own', 4);
    const xmas = await videos('xmas', 3);
    const parent = await makeChannel('Music Mix', 25, own);
    await makeAlternate(parent, 'Christmas Music Mix', CHRISTMAS, xmas);
    // A mirror of the channel, shuffled independently, as channels 26-28 will be.
    const mirror = (await channelDb.copyChannel(parent, false, true)).channel.uuid;
    const pool = async (id: string) =>
      [...(await channelDb.loadLineup(id, true)).items.map((i) => (i.type === 'content' ? i.id : ''))].sort();

    expect(await pool(mirror)).toEqual([...own].sort());

    // The season starts: the channel shows the alternate, and so does its mirror.
    await service.refresh(at(12, 10));
    await channelDb.mirrorSyncIdle(parent);
    expect(await pool(mirror)).toEqual([...xmas].sort());
    expect(await linkedPrograms(kysely, mirror)).toEqual([...xmas].sort());

    // The season ends: the channel is back to its own, and so is its mirror.
    await service.refresh(at(12, 26));
    await channelDb.mirrorSyncIdle(parent);
    expect(await pool(mirror)).toEqual([...own].sort());
    expect(await linkedPrograms(kysely, mirror)).toEqual([...own].sort());
  });

  test('a copy does not follow later changes to its source', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, idsOf, itemsFor } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const xmas = await videos('xmas', 3);
    const parent = await makeChannel('Mix', 25, await videos('own', 2));
    const source = await makeChannel('Christmas', 29, xmas);
    const alt = await service.create(parent, { name: 'Christmas Mix', window: CHRISTMAS, start: { type: 'copyOf', channelId: source } });
    await settle();

    await channelDb.saveLineup(source, { items: itemsFor([...xmas, ...(await videos('later', 2))]) });
    await settle();

    expect(await idsOf(alt.id)).toEqual(xmas);
  });

  test('copying another channel refuses nonsense, with a reason', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Mix', 25, await videos('own', 2));
    const alt = await makeAlternate(parent, 'Christmas', CHRISTMAS, await videos('x', 1));

    await expect(
      service.create(parent, { name: 'A', window: EASTER, start: { type: 'copyOf', channelId: parent } }),
    ).rejects.toThrow(/itself/);
    await expect(
      service.create(parent, { name: 'B', window: EASTER, start: { type: 'copyOf', channelId: alt.id } }),
    ).rejects.toThrow(/ordinary channel/);
    await expect(
      service.create(parent, { name: 'C', window: EASTER, start: { type: 'copyOf', channelId: 'no-such-channel' } }),
    ).rejects.toThrow(/ordinary channel/);
  });

  test('puts back the channel\'s own music rule and mirror link, and other settings are never touched', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, row } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Pop', 7, await videos('own', 2));
    await kysely.updateTable('channel').set({
      musicRule: JSON.stringify({ genres: ['pop'], pathIncludes: ['/nowhere/'] }),
      groupTitle: 'music',
      stealth: 0,
    }).where('uuid', '=', parent).execute();
    const alt = await makeAlternate(parent, 'Christmas Pop', CHRISTMAS, await videos('x', 1));
    await kysely.updateTable('channel').set({ musicRule: null }).where('uuid', '=', alt.id).execute();
    const before = await row(parent);

    await service.refresh(at(12, 10));
    const during = await row(parent);
    expect(during.musicRule).toBeNull(); // the alternate's (none)
    // What an alternate must never change.
    expect([during.number, during.groupTitle, during.transcodeConfigId, during.stealth]).toEqual(
      [before.number, before.groupTitle, before.transcodeConfigId, before.stealth],
    );

    await service.refresh(at(7, 4));
    expect((await row(parent)).musicRule).toEqual({ genres: ['pop'], pathIncludes: ['/nowhere/'] });
  });

  test('deleting the channel deletes its alternates and the stored original', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, stashRows } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const parent = await makeChannel('Comedy', 7, await videos('own', 2));
    const a = await makeAlternate(parent, 'Christmas', CHRISTMAS, await videos('x', 1));
    const b = await makeAlternate(parent, 'Easter', EASTER, await videos('y', 1));
    await service.refresh(at(12, 10));

    await service.removeAllFor(parent);

    expect(await stashRows()).toEqual([]);
    expect(await channelDb.getChannel(a.id)).toBeUndefined();
    expect(await channelDb.getChannel(b.id)).toBeUndefined();
    expect(await channelDb.getChannel(parent)).toBeDefined(); // the channel itself is for the caller to delete
  });

  test('channels are independent: one channel\'s alternate does not touch another', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, videos, makeChannel, makeAlternate, row, idsOf, shown } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const ownA = await videos('a', 2);
    const ownB = await videos('b', 2);
    const a = await makeChannel('A', 7, ownA);
    const b = await makeChannel('B', 8, ownB);
    await makeAlternate(a, 'A Christmas', CHRISTMAS, await videos('xa', 1));
    await makeAlternate(b, 'B Easter', EASTER, await videos('xb', 1));

    await service.refresh(at(12, 10));

    expect(await shown(a)).toBe('A Christmas');
    expect(await shown(b)).toBe('B');
    expect(await idsOf(b)).toEqual(ownB);
  });
});
