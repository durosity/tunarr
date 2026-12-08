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
import { ChannelReconciliationService } from '../services/ChannelReconciliationService.ts';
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

async function insertProgram(
  kysely: Kysely<DB>,
  overrides: {
    state?: 'ok' | 'missing';
    externalKey: string;
    title?: string;
  },
): Promise<string> {
  const uuid = v4();
  await kysely
    .insertInto('program')
    .values({
      uuid,
      title: overrides.title ?? faker.music.songName(),
      type: 'episode',
      duration: 60_000,
      sourceType: 'plex',
      externalSourceId: 'plex',
      externalKey: overrides.externalKey,
      state: overrides.state ?? 'ok',
      canonicalId: uuid,
    })
    .execute();
  return uuid;
}

async function addExternalId(
  kysely: Kysely<DB>,
  programUuid: string,
  sourceType: 'tvdb' | 'tmdb' | 'imdb',
  externalKey: string,
): Promise<void> {
  await kysely
    .insertInto('programExternalId')
    .values({
      uuid: v4(),
      programUuid,
      sourceType,
      externalKey,
    })
    .execute();
}

// Mirrors the real shape confirmed against a live database: the file path
// for Plex-sourced content lives on program_external_id (direct_file_path),
// never on program.filePath.
async function addFilePath(
  kysely: Kysely<DB>,
  programUuid: string,
  externalKey: string,
  path: string,
): Promise<void> {
  await kysely
    .insertInto('programExternalId')
    .values({
      uuid: v4(),
      programUuid,
      sourceType: 'plex',
      externalKey,
      directFilePath: path,
    })
    .execute();
}

describe('ChannelReconciliationService', () => {
  test('swaps a missing program for one sharing its tvdb id', async ({
    channelDb,
    kysely,
    defaultTranscodeConfigId,
  }) => {
    const missingId = await insertProgram(kysely, {
      state: 'missing',
      externalKey: 'old-ratingkey-1',
      title: 'Episode 4',
    });
    const replacementId = await insertProgram(kysely, {
      state: 'ok',
      externalKey: 'new-ratingkey-1',
      title: 'Episode 4',
    });
    await addExternalId(kysely, missingId, 'tvdb', 'show1-s6e4');
    await addExternalId(kysely, replacementId, 'tvdb', 'show1-s6e4');

    const { channel } = await channelDb.saveChannel(
      createSaveableChannel(defaultTranscodeConfigId),
    );
    await channelDb.saveLineup(channel.uuid, {
      items: [{ type: 'content', id: missingId, durationMs: 60_000 }],
    });

    const service = new ChannelReconciliationService(kysely, channelDb as ChannelDB);
    const result = await service.reconcileChannel(channel.uuid);

    expect(result.replaced).toHaveLength(1);
    expect(result.replaced[0].replacedWithId).toBe(replacementId);
    expect(result.replaced[0].matchedVia).toBe('external_id');
    expect(result.unresolved).toHaveLength(0);

    const lineup = await channelDb.loadLineup(channel.uuid);
    expect(lineup.items[0]).toMatchObject({ id: replacementId });
  });

  describe('keeping the channel\'s program links in step', () => {
    // Which programs belong to a channel is recorded apart from its lineup,
    // and the guide reads that record. A swap that only edited the lineup left
    // every replacement unlinked, which hid items from the guide.
    const linked = async (kysely: Kysely<DB>, channelId: string) =>
      (
        await kysely
          .selectFrom('channelPrograms')
          .select('programUuid')
          .where('channelUuid', '=', channelId)
          .execute()
      )
        .map((r) => r.programUuid)
        .sort();

    test('links the replacement and unlinks the program it replaced', async ({
      channelDb,
      kysely,
      defaultTranscodeConfigId,
    }) => {
      const missingId = await insertProgram(kysely, { state: 'missing', externalKey: 'old-1', title: 'Ep' });
      const replacementId = await insertProgram(kysely, { state: 'ok', externalKey: 'new-1', title: 'Ep' });
      await addExternalId(kysely, missingId, 'tvdb', 'show-s1e1');
      await addExternalId(kysely, replacementId, 'tvdb', 'show-s1e1');
      const { channel } = await channelDb.saveChannel(createSaveableChannel(defaultTranscodeConfigId));
      const items = [{ type: 'content' as const, id: missingId, durationMs: 60_000 }];
      await channelDb.saveLineup(channel.uuid, { items });
      await channelDb.setChannelPrograms(channel.uuid, items); // as a real channel has
      expect(await linked(kysely, channel.uuid)).toEqual([missingId]);

      await new ChannelReconciliationService(kysely, channelDb as ChannelDB).reconcileChannel(channel.uuid);

      expect(await linked(kysely, channel.uuid)).toEqual([replacementId]);
    });

    test('repairs a channel whose links had already fallen out of step, even with nothing to replace', async ({
      channelDb,
      kysely,
      defaultTranscodeConfigId,
    }) => {
      const a = await insertProgram(kysely, { externalKey: 'a' });
      const b = await insertProgram(kysely, { externalKey: 'b' });
      const { channel } = await channelDb.saveChannel(createSaveableChannel(defaultTranscodeConfigId));
      const items = [
        { type: 'content' as const, id: a, durationMs: 60_000 },
        { type: 'content' as const, id: b, durationMs: 60_000 },
      ];
      await channelDb.saveLineup(channel.uuid, { items });
      await channelDb.setChannelPrograms(channel.uuid, items.slice(0, 1)); // b was never linked
      expect(await linked(kysely, channel.uuid)).toEqual([a]);

      const result = await new ChannelReconciliationService(kysely, channelDb as ChannelDB).reconcileChannel(channel.uuid);

      expect(result.replaced).toHaveLength(0);
      expect(await linked(kysely, channel.uuid)).toEqual([a, b].sort());
    });

    test('links stay unique when the swap leaves a duplicate that is removed', async ({
      channelDb,
      kysely,
      defaultTranscodeConfigId,
    }) => {
      const missingId = await insertProgram(kysely, { state: 'missing', externalKey: 'old-2', title: 'Ep' });
      const replacementId = await insertProgram(kysely, { state: 'ok', externalKey: 'new-2', title: 'Ep' });
      await addExternalId(kysely, missingId, 'tvdb', 'show-s1e2');
      await addExternalId(kysely, replacementId, 'tvdb', 'show-s1e2');
      const { channel } = await channelDb.saveChannel(createSaveableChannel(defaultTranscodeConfigId));
      const items = [
        { type: 'content' as const, id: missingId, durationMs: 60_000 },
        { type: 'content' as const, id: replacementId, durationMs: 60_000 },
      ];
      await channelDb.saveLineup(channel.uuid, { items });
      await channelDb.setChannelPrograms(channel.uuid, items);

      const result = await new ChannelReconciliationService(kysely, channelDb as ChannelDB).reconcileChannel(channel.uuid);

      expect(result.duplicatesRemoved).toBe(1);
      expect(await linked(kysely, channel.uuid)).toEqual([replacementId]);
    });
  });

  test('falls back to file path when there is no cross-reference id', async ({
    channelDb,
    kysely,
    defaultTranscodeConfigId,
  }) => {
    const missingId = await insertProgram(kysely, {
      state: 'missing',
      externalKey: 'old-ratingkey-2',
    });
    await addFilePath(
      kysely,
      missingId,
      'old-ratingkey-2',
      // Different parent folder (a rename), same filename -- the case
      // confirmed against real data.
      '/media/music-videos (old)/song.mp4',
    );
    const replacementId = await insertProgram(kysely, {
      state: 'ok',
      externalKey: 'new-ratingkey-2',
    });
    await addFilePath(
      kysely,
      replacementId,
      'new-ratingkey-2',
      '/media/music-videos/song.mp4',
    );

    const { channel } = await channelDb.saveChannel(
      createSaveableChannel(defaultTranscodeConfigId),
    );
    await channelDb.saveLineup(channel.uuid, {
      items: [{ type: 'content', id: missingId, durationMs: 60_000 }],
    });

    const service = new ChannelReconciliationService(kysely, channelDb as ChannelDB);
    const result = await service.reconcileChannel(channel.uuid);

    expect(result.replaced).toHaveLength(1);
    expect(result.replaced[0].replacedWithId).toBe(replacementId);
    expect(result.replaced[0].matchedVia).toBe('file_path');
  });

  describe('file path matching must be exact', () => {
    // The path columns hold what the media server says. Plex's own stream path
    // is generic ('/library/parts/<id>/<ts>/file.mkv'), so it says nothing
    // about which file this is.
    const addPaths = async (
      kysely: Kysely<DB>,
      programUuid: string,
      paths: { direct?: string | null; external?: string | null },
    ) => {
      await kysely
        .insertInto('programExternalId')
        .values({
          uuid: v4(),
          programUuid,
          sourceType: 'plex',
          externalKey: v4(),
          directFilePath: paths.direct ?? null,
          externalFilePath: paths.external ?? null,
        })
        .execute();
    };

    const reconcile = async (
      channelDb: IChannelDB,
      kysely: Kysely<DB>,
      defaultTranscodeConfigId: string,
      missingId: string,
    ) => {
      const { channel } = await channelDb.saveChannel(createSaveableChannel(defaultTranscodeConfigId));
      await channelDb.saveLineup(channel.uuid, {
        items: [{ type: 'content', id: missingId, durationMs: 60_000 }],
      });
      return new ChannelReconciliationService(kysely, channelDb as ChannelDB).reconcileChannel(channel.uuid);
    };

    test("does not treat Plex's generic stream path as a file name", async ({
      channelDb, kysely, defaultTranscodeConfigId,
    }) => {
      // The missing program has no real path, only the generic stream one.
      const missingId = await insertProgram(kysely, { state: 'missing', externalKey: 'm1' });
      await addPaths(kysely, missingId, { external: '/library/parts/111/222/file.mkv' });
      // An unrelated program whose stream path ends the same way.
      const unrelated = await insertProgram(kysely, { state: 'ok', externalKey: 'u1' });
      await addPaths(kysely, unrelated, { external: '/library/parts/333/444/file.mkv', direct: '/media/Other Show/S01E01.mkv' });

      const result = await reconcile(channelDb, kysely, defaultTranscodeConfigId, missingId);

      expect(result.replaced).toHaveLength(0);
      expect(result.unresolved).toHaveLength(1);
    });

    test('does not match a longer file name that merely ends the same way', async ({
      channelDb, kysely, defaultTranscodeConfigId,
    }) => {
      const missingId = await insertProgram(kysely, { state: 'missing', externalKey: 'm2' });
      await addPaths(kysely, missingId, { direct: '/media/Song.mp4' });
      const remix = await insertProgram(kysely, { state: 'ok', externalKey: 'u2' });
      await addPaths(kysely, remix, { direct: '/media/Remix - Song.mp4' });

      const result = await reconcile(channelDb, kysely, defaultTranscodeConfigId, missingId);

      expect(result.replaced).toHaveLength(0);
    });

    test('treats % and _ in a file name as ordinary characters', async ({
      channelDb, kysely, defaultTranscodeConfigId,
    }) => {
      const missingId = await insertProgram(kysely, { state: 'missing', externalKey: 'm3' });
      await addPaths(kysely, missingId, { direct: '/media/100%_Dance.mp4' });
      const lookalike = await insertProgram(kysely, { state: 'ok', externalKey: 'u3' });
      await addPaths(kysely, lookalike, { direct: '/media/100xxDance.mp4' }); // what the wildcards would match

      const result = await reconcile(channelDb, kysely, defaultTranscodeConfigId, missingId);

      expect(result.replaced).toHaveLength(0);
    });

    test('still finds the same file in a different folder', async ({
      channelDb, kysely, defaultTranscodeConfigId,
    }) => {
      const missingId = await insertProgram(kysely, { state: 'missing', externalKey: 'm4' });
      await addPaths(kysely, missingId, { direct: '/old folder/100%_Dance.mp4' });
      const moved = await insertProgram(kysely, { state: 'ok', externalKey: 'u4' });
      await addPaths(kysely, moved, { direct: '/new folder/100%_Dance.mp4' });

      const result = await reconcile(channelDb, kysely, defaultTranscodeConfigId, missingId);

      expect(result.replaced).toHaveLength(1);
      expect(result.replaced[0]!.replacedWithId).toBe(moved);
      expect(result.replaced[0]!.matchedVia).toBe('file_path');
    });

    test('a real path on a non-Plex source (local files) is still matched', async ({
      channelDb, kysely, defaultTranscodeConfigId,
    }) => {
      const missingId = await insertProgram(kysely, { state: 'missing', externalKey: 'm5' });
      await addPaths(kysely, missingId, { external: '/mnt/videos/old/clip.mp4' });
      const found = await insertProgram(kysely, { state: 'ok', externalKey: 'u5' });
      await addPaths(kysely, found, { external: '/mnt/videos/new/clip.mp4' });

      const result = await reconcile(channelDb, kysely, defaultTranscodeConfigId, missingId);

      expect(result.replaced).toHaveLength(1);
      expect(result.replaced[0]!.replacedWithId).toBe(found);
    });
  });

  test('reports a missing program it cannot match, leaving the lineup alone', async ({
    channelDb,
    kysely,
    defaultTranscodeConfigId,
  }) => {
    const missingId = await insertProgram(kysely, {
      state: 'missing',
      externalKey: 'orphan-1',
      title: 'Gone Forever',
    });

    const { channel } = await channelDb.saveChannel(
      createSaveableChannel(defaultTranscodeConfigId),
    );
    await channelDb.saveLineup(channel.uuid, {
      items: [{ type: 'content', id: missingId, durationMs: 60_000 }],
    });

    const service = new ChannelReconciliationService(kysely, channelDb as ChannelDB);
    const result = await service.reconcileChannel(channel.uuid);

    expect(result.replaced).toHaveLength(0);
    expect(result.unresolved).toHaveLength(1);
    expect(result.unresolved[0].programId).toBe(missingId);

    const lineup = await channelDb.loadLineup(channel.uuid);
    expect(lineup.items[0]).toMatchObject({ id: missingId });
  });

  test('dedupes when the replacement is already elsewhere in the lineup', async ({
    channelDb,
    kysely,
    defaultTranscodeConfigId,
  }) => {
    const missingId = await insertProgram(kysely, {
      state: 'missing',
      externalKey: 'old-ratingkey-3',
    });
    const replacementId = await insertProgram(kysely, {
      state: 'ok',
      externalKey: 'new-ratingkey-3',
    });
    await addExternalId(kysely, missingId, 'tvdb', 'show2-s1e1');
    await addExternalId(kysely, replacementId, 'tvdb', 'show2-s1e1');

    const { channel } = await channelDb.saveChannel(
      createSaveableChannel(defaultTranscodeConfigId),
    );
    // Replacement already sits later in the lineup; swapping the missing
    // entry would otherwise create a second copy of it.
    await channelDb.saveLineup(channel.uuid, {
      items: [
        { type: 'content', id: missingId, durationMs: 60_000 },
        { type: 'content', id: replacementId, durationMs: 60_000 },
      ],
    });

    const service = new ChannelReconciliationService(kysely, channelDb as ChannelDB);
    const result = await service.reconcileChannel(channel.uuid);

    expect(result.replaced).toHaveLength(1);
    expect(result.duplicatesRemoved).toBe(1);

    const lineup = await channelDb.loadLineup(channel.uuid);
    expect(lineup.items).toHaveLength(1);
    expect(lineup.items[0]).toMatchObject({ id: replacementId });
  });

  test('skips a schedule-driven channel rather than editing its lineup', async ({
    channelDb,
    kysely,
    defaultTranscodeConfigId,
  }) => {
    const missingId = await insertProgram(kysely, {
      state: 'missing',
      externalKey: 'old-ratingkey-4',
    });

    const { channel } = await channelDb.saveChannel(
      createSaveableChannel(defaultTranscodeConfigId),
    );
    await channelDb.saveLineup(channel.uuid, {
      items: [{ type: 'content', id: missingId, durationMs: 60_000 }],
      schedule: {
        type: 'random',
        flexPreference: 'distribute',
        maxDays: 1,
        padMs: 0,
        padStyle: 'slot',
        slots: [],
        randomDistribution: 'uniform',
        lockWeights: false,
      } as any,
    });

    const service = new ChannelReconciliationService(kysely, channelDb as ChannelDB);
    const result = await service.reconcileChannel(channel.uuid);

    expect(result.skipped).toBeDefined();
    expect(result.replaced).toHaveLength(0);
    expect(result.unresolved).toHaveLength(0);
  });
});
