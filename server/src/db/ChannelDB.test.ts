import { faker } from '@faker-js/faker';
import { SaveableChannel } from '@tunarr/types';
import { eq } from 'drizzle-orm';
import tmp from 'tmp-promise';
import { copyPreMigratedDb } from '../testing/testDbFactory.ts';
import { mock } from 'ts-mockito';
import { v4 } from 'uuid';
import { test as baseTest, describe, expect, vi } from 'vitest';
import { bootstrapTunarr } from '../bootstrap.ts';
import dayjs from '../util/dayjs.ts';
import { globalOptions, setGlobalOptionsUnchecked } from '../globals.ts';
import { CacheImageService } from '../services/cacheImageService.ts';
import { ChannelLineupLock } from '../services/ChannelLineupLock.ts';
import { FileSystemService } from '../services/FileSystemService.ts';
import { LoggerFactory } from '../util/logging/LoggerFactory.ts';
import { ChannelDB } from './ChannelDB.ts';
import { ProgramConverter } from './converters/ProgramConverter.ts';
import { DBAccess } from './DBAccess.ts';
import { Channel as ChannelTable } from './schema/Channel.ts';
import { ContentItem } from './derived_types/Lineup.ts';
import type { IChannelDB } from './interfaces/IChannelDB.ts';
import { ChannelPrograms } from './schema/ChannelPrograms.ts';
import { FillerShow } from './schema/FillerShow.ts';
import { Program } from './schema/Program.ts';
import { IProgramDB } from './interfaces/IProgramDB.ts';
import {
  BasicChannelRepository,
  MirrorNotAllowedError,
} from './channel/BasicChannelRepository.ts';
import { lineupPoolSignature } from './lineupUtil.ts';
import { isChannelHidden } from '../services/channelVisibility.ts';
import { ChannelProgramRepository } from './channel/ChannelProgramRepository.ts';
import { LineupRepository } from './channel/LineupRepository.ts';
import { ChannelConfigRepository } from './channel/ChannelConfigRepository.ts';
import { ChannelReadOpsRepository } from './channel/ChannelReadOpsRepository.ts';
import { MaterializeLineupCommand } from '../commands/MaterializeLineupCommand.ts';

type Fixture = {
  db: string;
  channelDb: IChannelDB;
  drizzle: any;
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
    // Close the database connection before cleanup
    const dbPath = `${dbResult.path}/db.db`;
    await DBAccess.instance.closeConnection(dbPath);
    await dbResult.cleanup();
  },
  channelDb: async ({ db: _ }, use) => {
    const dbAccess = DBAccess.instance;

    const mockWorkerPoolFactory = () =>
      ({
        submit: async (task: any) => {
          if (typeof task === 'function') {
            return await task();
          }
          return task;
        },
        queueTask: async (task: any) => {
          return { result: task };
        },
      }) as any;

    const mockMaterializeLineupCommand = {
      execute: async () => ({}),
    } as any;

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
  drizzle: async ({}, use) => {
    await use(DBAccess.instance.drizzle);
  },
  defaultTranscodeConfigId: async ({ db: _ }, use) => {
    const dbAccess = DBAccess.instance;
    const config = await dbAccess
      .db!.selectFrom('transcodeConfig')
      .select('uuid')
      .where('isDefault', '=', 1)
      .executeTakeFirst();
    if (!config) {
      throw new Error('Default transcode config not found');
    }
    await use(config.uuid);
  },
});

// Helper function to create valid SaveableChannel objects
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
    offline: {
      mode: 'pic' as const,
    },
    guideMinimumDuration: 30000,
    icon: {
      path: '',
      width: 100,
      duration: 0,
      position: 'bottom-right' as const,
    },
    disableFillerOverlay: false,
    groupTitle: '',
    stealth: false,
    streamMode: 'hls' as const,
    transcodeConfigId,
    subtitlesEnabled: false,
    ...overrides,
  };
}

describe('ChannelDB', () => {
  describe('Channel CRUD Operations', () => {
    test('should create a new channel', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId);

      const result = await channelDb.saveChannel(channelData);

      expect(result.channel.uuid).toBeDefined();
      expect(result.channel.name).toBe(channelData.name);
      expect(result.channel.number).toBe(channelData.number);
      expect(result.lineup.items).toHaveLength(0);
    });

    test('should retrieve channel by UUID', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Test Channel',
        number: 100,
      });

      const created = await channelDb.saveChannel(channelData);
      const retrieved = await channelDb.getChannel(created.channel.uuid);

      expect(retrieved).toBeDefined();
      expect(retrieved?.uuid).toBe(created.channel.uuid);
      expect(retrieved?.name).toBe(channelData.name);
    });

    test('should retrieve channel by number', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelNumber = faker.number.int({ min: 1, max: 999 });
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Test Channel',
        number: channelNumber,
      });

      const created = await channelDb.saveChannel(channelData);
      const retrieved = await channelDb.getChannel(channelNumber);

      expect(retrieved).toBeDefined();
      expect(retrieved?.uuid).toBe(created.channel.uuid);
      expect(retrieved?.number).toBe(channelNumber);
    });

    test('should update an existing channel', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Original Name',
        number: 200,
      });

      const created = await channelDb.saveChannel(channelData);

      const updateData: SaveableChannel = {
        ...channelData,
        name: 'Updated Name',
        number: 201,
      };

      const updated = await channelDb.updateChannel(
        created.channel.uuid,
        updateData,
      );

      expect(updated.channel.uuid).toBe(created.channel.uuid);
      expect(updated.channel.name).toBe('Updated Name');
      expect(updated.channel.number).toBe(201);
    });

    test('rounds an updated start time to the minute', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId),
      );

      const startTime = +dayjs().startOf('minute') + 37_123;
      const updated = await channelDb.updateChannel(created.channel.uuid, {
        ...createSaveableChannel(defaultTranscodeConfigId),
        id: created.channel.uuid,
        number: created.channel.number,
        startTime,
      });

      expect(updated.channel.startTime).toBe(
        +dayjs(startTime).startOf('minute'),
      );
    });

    test('ignores an updated start time on a channel that rebuilds each cycle', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId),
      );
      await channelDb.updateLineupConfig(
        created.channel.uuid,
        'rebuildEachCycle',
        true,
      );

      // The server owns this channel's start time down to the millisecond, so
      // a settings form holding a stale, minute-rounded value cannot move it.
      const updated = await channelDb.updateChannel(created.channel.uuid, {
        ...createSaveableChannel(defaultTranscodeConfigId),
        id: created.channel.uuid,
        number: created.channel.number,
        startTime: created.channel.startTime - 24 * 60 * 60 * 1000,
      });

      expect(updated.channel.startTime).toBe(created.channel.startTime);
    });

    test('stops a channel rebuilding when it turns on-demand', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId),
      );
      await channelDb.updateLineupConfig(
        created.channel.uuid,
        'rebuildEachCycle',
        true,
      );

      const updated = await channelDb.updateChannel(created.channel.uuid, {
        ...createSaveableChannel(defaultTranscodeConfigId),
        id: created.channel.uuid,
        number: created.channel.number,
        onDemand: { enabled: true },
      });

      expect(updated.lineup.onDemandConfig).toBeDefined();
      expect(updated.lineup.rebuildEachCycle).toBeUndefined();
      expect(updated.lineup.cycles).toBeUndefined();
    });

    test('should delete a channel', async ({
      channelDb,
      drizzle,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Channel to Delete',
        number: 300,
      });

      const created = await channelDb.saveChannel(channelData);

      await channelDb.deleteChannel(created.channel.uuid);

      const retrieved = await channelDb.getChannel(created.channel.uuid);
      expect(retrieved).toBeUndefined();
    });

    test('should check if channel exists', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Existence Check Channel',
        number: 400,
      });

      const created = await channelDb.saveChannel(channelData);

      const exists = await channelDb.channelExists(created.channel.uuid);
      expect(exists).toBe(true);

      const notExists = await channelDb.channelExists(v4());
      expect(notExists).toBe(false);
    });

    test('should get all channels', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      // Create multiple channels
      for (let i = 0; i < 3; i++) {
        const channelData = createSaveableChannel(defaultTranscodeConfigId, {
          name: `Channel ${i}`,
          number: 500 + i,
        });
        await channelDb.saveChannel(channelData);
      }

      const channels = await channelDb.getAllChannels();
      expect(channels.length).toBeGreaterThanOrEqual(3);
    });

    test('should clear filler collections when updating with an empty list', async ({
      channelDb,
      drizzle,
      defaultTranscodeConfigId,
    }) => {
      const fillerShowId = v4();

      await drizzle.insert(FillerShow).values({
        uuid: fillerShowId,
        name: 'Test Filler',
      });

      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Filler Clear Test Channel',
        fillerCollections: [
          {
            id: fillerShowId,
            weight: 1,
            cooldownSeconds: 0,
          },
        ],
      });

      const created = await channelDb.saveChannel(channelData);

      expect(created.channel.fillerShows).toHaveLength(1);

      const updated = await channelDb.updateChannel(created.channel.uuid, {
        ...channelData,
        fillerCollections: [],
      });

      expect(updated.channel.fillerShows).toHaveLength(0);
    });
  });

  describe('Channel Lineup Operations', () => {
    test('should save and load lineup', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Lineup Test Channel',
        number: 600,
      });

      const created = await channelDb.saveChannel(channelData);

      const lineupData = {
        items: [
          {
            type: 'offline' as const,
            durationMs: 30000,
          },
        ],
        startTimeOffsets: [0],
      };

      await channelDb.saveLineup(created.channel.uuid, lineupData);

      const lineup = await channelDb.loadLineup(created.channel.uuid);

      expect(lineup.items).toHaveLength(1);
      expect(lineup.items[0].type).toBe('offline');
    });

    test('should not hand out the cached lineup by reference', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          name: 'Lineup Aliasing Channel',
          number: 601,
        }),
      );

      await channelDb.saveLineup(created.channel.uuid, {
        items: [
          { type: 'offline' as const, durationMs: 1000 },
          { type: 'offline' as const, durationMs: 2000 },
          { type: 'offline' as const, durationMs: 3000 },
        ],
        startTimeOffsets: [0, 1000, 3000],
      });

      // A reader takes the lineup and then yields, as the guide build does.
      const readerLineup = await channelDb.loadLineup(created.channel.uuid);
      const itemsAtReadTime = readerLineup.items;
      const offsetsAtReadTime = readerLineup.startTimeOffsets;

      // A writer replaces the lineup while the reader still holds its copy.
      await channelDb.saveLineup(created.channel.uuid, {
        items: [{ type: 'offline' as const, durationMs: 5000 }],
        startTimeOffsets: [0],
      });

      // The reader's view must be the one it read, not the writer's.
      expect(readerLineup.items).toBe(itemsAtReadTime);
      expect(readerLineup.items).toHaveLength(3);
      expect(readerLineup.startTimeOffsets).toBe(offsetsAtReadTime);
      expect(readerLineup.startTimeOffsets).toHaveLength(3);

      // A fresh load sees the write.
      const afterWrite = await channelDb.loadLineup(created.channel.uuid);
      expect(afterWrite).not.toBe(readerLineup);
      expect(afterWrite.items).toHaveLength(1);
    });

    test('should not let a mutated loaded lineup leak into the cache', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          name: 'Lineup Mutation Channel',
          number: 602,
        }),
      );

      await channelDb.saveLineup(created.channel.uuid, {
        items: [
          { type: 'offline' as const, durationMs: 1000 },
          { type: 'offline' as const, durationMs: 2000 },
        ],
        startTimeOffsets: [0, 1000],
      });

      const lineup = await channelDb.loadLineup(created.channel.uuid);
      lineup.items = [];
      lineup.startTimeOffsets = [];

      const reloaded = await channelDb.loadLineup(created.channel.uuid);
      expect(reloaded.items).toHaveLength(2);
      expect(reloaded.startTimeOffsets).toHaveLength(2);
    });

    test('should still persist removeProgramsFromLineup edits', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          name: 'Lineup Removal Channel',
          number: 603,
        }),
      );

      const programId = v4();
      await channelDb.saveLineup(created.channel.uuid, {
        items: [
          {
            type: 'content' as const,
            id: programId,
            durationMs: 1000,
          } as ContentItem,
          { type: 'offline' as const, durationMs: 2000 },
        ],
        startTimeOffsets: [0, 1000],
      });

      await channelDb.removeProgramsFromLineup(created.channel.uuid, [
        programId,
      ]);

      const reloaded = await channelDb.loadLineup(created.channel.uuid);
      expect(reloaded.items).toHaveLength(2);
      expect(reloaded.items[0].type).toBe('offline');
      expect(reloaded.items[0].durationMs).toBe(1000);
    });

    test('should keep where a custom show mid-roll segment resumes', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          name: 'Custom Show Mid-roll Channel',
          number: 604,
        }),
      );

      const programId = v4();
      const customShowId = v4();
      await channelDb.saveLineup(created.channel.uuid, {
        items: [
          {
            type: 'content' as const,
            id: programId,
            customShowId,
            durationMs: 1000,
          },
          {
            type: 'content' as const,
            id: programId,
            customShowId,
            durationMs: 2000,
            startOffsetMs: 1000,
          },
        ],
        startTimeOffsets: [0, 1000],
      });

      const condensed = await channelDb.loadCondensedLineup(
        created.channel.uuid,
      );

      expect(
        condensed?.lineup.map((p) =>
          p.type === 'custom'
            ? { type: p.type, startOffsetMs: p.startOffsetMs }
            : { type: p.type },
        ),
      ).toEqual([
        { type: 'custom', startOffsetMs: undefined },
        { type: 'custom', startOffsetMs: 1000 },
      ]);
    });

    test('should load channel and lineup together', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Combined Load Channel',
        number: 700,
      });

      const created = await channelDb.saveChannel(channelData);

      const lineupData = {
        items: [
          {
            type: 'offline' as const,
            durationMs: 60000,
          },
        ],
        startTimeOffsets: [0],
      };

      await channelDb.saveLineup(created.channel.uuid, lineupData);

      const result = await channelDb.loadChannelAndLineup(created.channel.uuid);

      expect(result).toBeDefined();
      expect(result?.channel.uuid).toBe(created.channel.uuid);
      expect(result?.lineup.items).toHaveLength(1);
    });

    test('addChannelPrograms keeps the rows already there', async ({
      channelDb,
      defaultTranscodeConfigId,
      drizzle,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId),
      );

      const programIds: string[] = [];
      for (let i = 0; i < 3; i++) {
        const programId = v4();
        await drizzle.insert(Program).values({
          uuid: programId,
          duration: 30000,
          type: 'movie',
          sourceType: 'plex',
          externalKey: faker.string.alphanumeric({ length: 16 }),
          externalSourceId: faker.string.alphanumeric({ length: 16 }),
          title: `Union Movie ${i}`,
          year: 2020 + i,
        });
        programIds.push(programId);
      }

      const [first] = programIds;
      if (first === undefined) {
        throw new Error('expected the inserted programs');
      }

      channelDb.replaceChannelPrograms(created.channel.uuid, [first]);
      // The list overlaps what is already there, which the composite primary
      // key would otherwise reject.
      channelDb.addChannelPrograms(created.channel.uuid, programIds);

      const rows: { programUuid: string }[] = await drizzle
        .select({ programUuid: ChannelPrograms.programUuid })
        .from(ChannelPrograms)
        .where(eq(ChannelPrograms.channelUuid, created.channel.uuid));

      expect(new Set(rows.map((row) => row.programUuid))).toEqual(
        new Set(programIds),
      );
    });

    test('should load condensed lineup with offset and limit', async ({
      channelDb,
      defaultTranscodeConfigId,
      drizzle,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Condensed Lineup Channel',
        number: 800,
      });

      const created = await channelDb.saveChannel(channelData);

      // Create 10 programs and associate them with the channel
      const programIds: string[] = [];
      for (let i = 0; i < 10; i++) {
        const programId = v4();
        await drizzle.insert(Program).values({
          uuid: programId,
          duration: 30000,
          type: 'movie',
          sourceType: 'plex',
          externalKey: faker.string.alphanumeric({ length: 16 }),
          externalSourceId: faker.string.alphanumeric({ length: 16 }),
          title: `Test Movie ${i}`,
          year: 2020 + i,
        });

        // Associate program with channel
        await drizzle.insert(ChannelPrograms).values({
          channelUuid: created.channel.uuid,
          programUuid: programId,
        });

        programIds.push(programId);
      }

      // Create lineup with the created programs
      const lineupData = {
        items: programIds.map(
          (id) =>
            ({
              type: 'content' as const,
              id,
              durationMs: 30000,
            }) satisfies ContentItem,
        ),
        startTimeOffsets: Array.from({ length: 10 }, (_, i) => i * 30000),
      };

      await channelDb.saveLineup(created.channel.uuid, lineupData);

      // Load with offset and limit
      const condensed = await channelDb.loadCondensedLineup(
        created.channel.uuid,
        2,
        5,
      );

      expect(condensed).toBeDefined();
      expect(condensed?.lineup).toBeDefined();
      expect(condensed?.lineup.length).toBeLessThanOrEqual(5);
      expect(condensed?.lineup.length).toBeGreaterThan(0);
    });

    test('should update lineup config', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Config Update Channel',
        number: 900,
      });

      const created = await channelDb.saveChannel(channelData);

      // Should not throw
      await expect(
        channelDb.updateLineupConfig(
          created.channel.uuid,
          'channelId',
          created.channel.uuid,
        ),
      ).resolves.not.toThrow();
    });
  });

  describe('Channel Start Time Management', () => {
    test('should update channel start time', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Start Time Channel',
        number: 1000,
        startTime: 1000000,
      });

      const created = await channelDb.saveChannel(channelData);
      const newStartTime = Date.now();

      await channelDb.updateChannelStartTime(
        created.channel.uuid,
        newStartTime,
      );

      const retrieved = await channelDb.getChannel(created.channel.uuid);
      expect(retrieved?.startTime).toBe(newStartTime);
    });

    test('snaps an off-minute start time to the minute when settings are saved', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Rebased Channel',
        number: 1001,
        startTime: 1_760_000_040_000,
      });
      const created = await channelDb.saveChannel(channelData);

      const rebased = 1_760_000_071_234;
      await channelDb.updateChannelStartTime(created.channel.uuid, rebased);

      const updated = await channelDb.updateChannel(created.channel.uuid, {
        ...channelData,
        startTime: rebased,
        name: 'Renamed',
      });

      expect(updated.channel.name).toBe('Renamed');
      expect(updated.channel.startTime).toBe(1_760_000_040_000);
    });

    test('rounds a new start time to the minute', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Moved Channel',
        number: 1002,
        startTime: 1_760_000_040_000,
      });
      const created = await channelDb.saveChannel(channelData);

      const updated = await channelDb.updateChannel(created.channel.uuid, {
        ...channelData,
        startTime: 1_760_003_671_234,
      });

      expect(updated.channel.startTime).toBe(1_760_003_640_000);
    });

    test('settings saves do not overwrite the lineup duration', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Duration Channel',
        number: 1003,
      });
      const created = await channelDb.saveChannel(channelData);
      await channelDb.saveLineup(created.channel.uuid, {
        items: [{ type: 'offline', durationMs: 90_000 }],
        schedule: null,
      });

      // A form loaded before the lineup change still holds the old duration.
      const updated = await channelDb.updateChannel(created.channel.uuid, {
        ...channelData,
        duration: 1,
      });

      expect(updated.channel.duration).toBe(90_000);
    });

    test('should sync channel duration', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Duration Sync Channel',
        number: 1100,
      });

      const created = await channelDb.saveChannel(channelData);

      // Create lineup
      const lineupData = {
        items: [
          {
            type: 'offline' as const,
            durationMs: 60000,
          },
          {
            type: 'offline' as const,
            durationMs: 120000,
          },
        ],
        startTimeOffsets: [0, 60000],
      };

      await channelDb.saveLineup(created.channel.uuid, lineupData);
      // await channelDb.du(created.channel.uuid);

      const retrieved = await channelDb.getChannel(created.channel.uuid);
      expect(retrieved?.duration).toBe(180000); // Sum of durations
    });
  });

  describe('Channel Copy Operation', () => {
    test('should copy a channel with new number', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Original Channel',
        number: 1200,
      });

      const created = await channelDb.saveChannel(channelData);

      const copied = await channelDb.copyChannel(created.channel.uuid);

      expect(copied.channel.uuid).not.toBe(created.channel.uuid);
      expect(copied.channel.name).toContain('Copy');
      expect(copied.channel.number).not.toBe(created.channel.number);
    });

    test('should copy channel lineup', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Original with Lineup',
        number: 1300,
      });

      const created = await channelDb.saveChannel(channelData);

      const lineupData = {
        items: [
          {
            type: 'offline' as const,
            durationMs: 30000,
          },
          {
            type: 'offline' as const,
            durationMs: 60000,
          },
        ],
        startTimeOffsets: [0, 30000],
      };

      await channelDb.saveLineup(created.channel.uuid, lineupData);

      const copied = await channelDb.copyChannel(created.channel.uuid);

      expect(copied.lineup.items).toHaveLength(2);
      expect(copied.lineup.items[0].durationMs).toBe(30000);
      expect(copied.lineup.items[1].durationMs).toBe(60000);
    });

    test('should shuffle the lineup and recompute offsets when requested', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Original to Shuffle',
        number: 1350,
      });

      const created = await channelDb.saveChannel(channelData);

      // Four distinct durations so a rotation is easy to detect unambiguously.
      const lineupData = {
        items: [
          { type: 'offline' as const, durationMs: 10000 },
          { type: 'offline' as const, durationMs: 20000 },
          { type: 'offline' as const, durationMs: 30000 },
          { type: 'offline' as const, durationMs: 40000 },
        ],
        startTimeOffsets: [0, 10000, 30000, 60000],
      };
      await channelDb.saveLineup(created.channel.uuid, lineupData);

      // Math.random always returning 0 makes Fisher-Yates swap every item
      // with index 0 on each pass, which works out to a deterministic
      // left-rotation by one -- [A,B,C,D] becomes [B,C,D,A]. Verifying an
      // exact permutation (rather than just "order changed") rules out a
      // test that would pass even if the shuffle were broken in some way
      // that still happened to reorder things.
      const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0);
      try {
        const copied = await channelDb.copyChannel(created.channel.uuid, true);

        expect(copied.lineup.items.map((i) => i.durationMs)).toEqual([
          20000, 30000, 40000, 10000,
        ]);
        // Offsets must be recomputed for the NEW order, not carried over
        // from the original -- otherwise the copy's guide/schedule would
        // be silently wrong.
        expect(copied.lineup.startTimeOffsets).toEqual([
          0, 20000, 50000, 90000, 100000,
        ]);
      } finally {
        randomSpy.mockRestore();
      }

      // The original channel's own lineup must be untouched.
      const originalLineup = await channelDb.loadLineup(created.channel.uuid);
      expect(originalLineup.items.map((i) => i.durationMs)).toEqual([
        10000, 20000, 30000, 40000,
      ]);
    });
  });

  describe('Mirror channels', () => {
    // Offline items with distinct durations keep these tests free of program
    // fixtures while still giving every item a unique identity in the pool.
    const offline = (durationMs: number) =>
      ({ type: 'offline' as const, durationMs });

    const makeSource = async (
      channelDb: IChannelDB,
      defaultTranscodeConfigId: string,
      number: number,
      items: ReturnType<typeof offline>[] = [
        offline(10_000),
        offline(20_000),
        offline(30_000),
        offline(40_000),
      ],
    ) => {
      const source = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          name: `Mirror Source ${number}`,
          number,
        }),
      );
      await channelDb.saveLineup(source.channel.uuid, { items });
      return source.channel.uuid;
    };

    test('creates a mirror linked to its source, holding the source pool', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const sourceId = await makeSource(channelDb, defaultTranscodeConfigId, 1400);

      const mirror = await channelDb.copyChannel(sourceId, false, true);

      expect(mirror.channel.mirrorOfChannelId).toBe(sourceId);
      expect(mirror.channel.name).toBe('Mirror Source 1400 - Mirror');
      const source = await channelDb.loadLineup(sourceId);
      expect(lineupPoolSignature(mirror.lineup.items)).toBe(
        lineupPoolSignature(source.items),
      );
    });

    test('shuffles the mirror independently of the source', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const sourceId = await makeSource(channelDb, defaultTranscodeConfigId, 1401);

      const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0);
      try {
        const mirror = await channelDb.copyChannel(sourceId, false, true);
        // Known rotation: [10,20,30,40] -> [20,30,40,10]
        expect(mirror.lineup.items.map((i) => i.durationMs)).toEqual([
          20_000, 30_000, 40_000, 10_000,
        ]);
      } finally {
        randomSpy.mockRestore();
      }

      const source = await channelDb.loadLineup(sourceId);
      expect(source.items.map((i) => i.durationMs)).toEqual([
        10_000, 20_000, 30_000, 40_000,
      ]);
    });

    test('follows the source when its content changes', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const sourceId = await makeSource(channelDb, defaultTranscodeConfigId, 1402);
      const mirror = await channelDb.copyChannel(sourceId, false, true);

      await channelDb.saveLineup(sourceId, {
        items: [
          offline(10_000),
          offline(20_000),
          offline(30_000),
          offline(40_000),
          offline(50_000),
        ],
      });
      await channelDb.mirrorSyncIdle(sourceId);

      const mirrorLineup = await channelDb.loadLineup(mirror.channel.uuid);
      expect(mirrorLineup.items).toHaveLength(5);
      expect(lineupPoolSignature(mirrorLineup.items)).toBe(
        lineupPoolSignature((await channelDb.loadLineup(sourceId)).items),
      );
      // The channel's duration follows too, not just the lineup file.
      const row = await channelDb.getChannel(mirror.channel.uuid);
      expect(row?.duration).toBe(150_000);
    });

    test('drops items the source removed', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const sourceId = await makeSource(channelDb, defaultTranscodeConfigId, 1403);
      const mirror = await channelDb.copyChannel(sourceId, false, true);

      await channelDb.saveLineup(sourceId, {
        items: [offline(10_000), offline(20_000)],
      });
      await channelDb.mirrorSyncIdle(sourceId);

      const mirrorLineup = await channelDb.loadLineup(mirror.channel.uuid);
      expect(mirrorLineup.items.map((i) => i.durationMs).sort()).toEqual([
        10_000, 20_000,
      ]);
    });

    test('leaves the mirror order alone when the source content is unchanged', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const sourceId = await makeSource(channelDb, defaultTranscodeConfigId, 1404);
      const mirror = await channelDb.copyChannel(sourceId, false, true);
      const before = (await channelDb.loadLineup(mirror.channel.uuid)).items;

      // Same pool, saved again in a different order: nothing new for the
      // mirror to pick up, so it must not be reshuffled mid-watch.
      await channelDb.saveLineup(sourceId, {
        items: [
          offline(40_000),
          offline(30_000),
          offline(20_000),
          offline(10_000),
        ],
      });
      await channelDb.mirrorSyncIdle(sourceId);

      const after = (await channelDb.loadLineup(mirror.channel.uuid)).items;
      expect(after).toEqual(before);
    });

    test('keeps the source ad breaks out of the mirror', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const sourceId = await makeSource(channelDb, defaultTranscodeConfigId, 1405, [
        offline(10_000),
        offline(20_000),
      ]);
      const adBreak = {
        type: 'content' as const,
        id: v4(),
        durationMs: 15_000,
        fillerListId: v4(),
        fillerType: 'break' as const,
      };
      await channelDb.saveLineup(sourceId, {
        items: [offline(10_000), adBreak, offline(20_000)],
      });

      const mirror = await channelDb.copyChannel(sourceId, false, true);

      expect(mirror.lineup.items).toHaveLength(2);
      expect(
        mirror.lineup.items.some(
          (i) => i.type === 'content' && i.fillerType === 'break',
        ),
      ).toBe(false);
    });

    test('tells listeners when a mirror has been rebuilt, and only then', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const sourceId = await makeSource(channelDb, defaultTranscodeConfigId, 1420);
      const mirror = await channelDb.copyChannel(sourceId, false, true);
      const rebuilt: string[] = [];
      channelDb.onMirrorRebuilt((id) => {
        rebuilt.push(id);
      });

      // Same pool, a different order: nothing new, so the mirror is left alone.
      await channelDb.saveLineup(sourceId, {
        items: [offline(40_000), offline(30_000), offline(20_000), offline(10_000)],
      });
      await channelDb.mirrorSyncIdle(sourceId);
      expect(rebuilt).toEqual([]);

      // New content: the mirror is rebuilt from it.
      await channelDb.saveLineup(sourceId, {
        items: [offline(10_000), offline(20_000), offline(30_000), offline(40_000), offline(50_000)],
      });
      await channelDb.mirrorSyncIdle(sourceId);
      expect(rebuilt).toEqual([mirror.channel.uuid]);

      // A forced reshuffle is a rebuild too.
      await channelDb.reshuffleMirror(mirror.channel.uuid);
      expect(rebuilt).toEqual([mirror.channel.uuid, mirror.channel.uuid]);
    });

    test('keeps many mirrors of one source in sync', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const sourceId = await makeSource(channelDb, defaultTranscodeConfigId, 1406);
      const mirrors = [];
      for (let i = 0; i < 12; i++) {
        mirrors.push(await channelDb.copyChannel(sourceId, false, true));
      }

      await channelDb.saveLineup(sourceId, {
        items: [offline(10_000), offline(20_000), offline(99_000)],
      });
      await channelDb.mirrorSyncIdle(sourceId);

      const expected = lineupPoolSignature(
        (await channelDb.loadLineup(sourceId)).items,
      );
      for (const mirror of mirrors) {
        const lineup = await channelDb.loadLineup(mirror.channel.uuid);
        expect(lineupPoolSignature(lineup.items)).toBe(expected);
      }
    });

    test('refuses to mirror a mirror', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const sourceId = await makeSource(channelDb, defaultTranscodeConfigId, 1407);
      const mirror = await channelDb.copyChannel(sourceId, false, true);

      await expect(
        channelDb.copyChannel(mirror.channel.uuid, false, true),
      ).rejects.toBeInstanceOf(MirrorNotAllowedError);
    });

    test('refuses to mirror a schedule-driven channel', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const { channel } = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          name: 'Scheduled',
          number: 1408,
        }),
      );
      await channelDb.saveLineup(channel.uuid, {
        items: [offline(10_000)],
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

      await expect(
        channelDb.copyChannel(channel.uuid, false, true),
      ).rejects.toBeInstanceOf(MirrorNotAllowedError);
    });

    describe('changing a mirror\'s source', () => {
      const poolOf = async (channelDb: IChannelDB, id: string) =>
        lineupPoolSignature((await channelDb.loadLineup(id)).items);

      test('points it at the new source: its content, shuffled, with everything else as it was', async ({
        channelDb,
        defaultTranscodeConfigId,
      }) => {
        const a = await makeSource(channelDb, defaultTranscodeConfigId, 1420);
        const b = await makeSource(channelDb, defaultTranscodeConfigId, 1421, [
          offline(50_000),
          offline(60_000),
          offline(70_000),
        ]);
        const mirror = await channelDb.copyChannel(a, false, true);
        const before = await channelDb.getChannel(mirror.channel.uuid);

        await channelDb.changeMirrorSource(mirror.channel.uuid, b);

        const after = await channelDb.getChannel(mirror.channel.uuid);
        expect(after?.mirrorOfChannelId).toBe(b);
        expect(await poolOf(channelDb, mirror.channel.uuid)).toBe(await poolOf(channelDb, b));
        expect((await channelDb.loadLineup(mirror.channel.uuid)).items).toHaveLength(3);
        // Name, number and the channel's duration (now the new content's).
        expect([after?.name, after?.number]).toEqual([before?.name, before?.number]);
        expect(after?.duration).toBe(180_000);
      });

      test('gives it a fresh shuffle of the new source', async ({
        channelDb,
        defaultTranscodeConfigId,
      }) => {
        const a = await makeSource(channelDb, defaultTranscodeConfigId, 1422);
        const b = await makeSource(channelDb, defaultTranscodeConfigId, 1423);
        const mirror = await channelDb.copyChannel(a, false, true);

        const spy = vi.spyOn(Math, 'random').mockReturnValue(0);
        try {
          await channelDb.changeMirrorSource(mirror.channel.uuid, b);
        } finally {
          spy.mockRestore();
        }

        // The known rotation of [10,20,30,40], as when a mirror is first made.
        expect(
          (await channelDb.loadLineup(mirror.channel.uuid)).items.map((i) => i.durationMs),
        ).toEqual([20_000, 30_000, 40_000, 10_000]);
        // ...and the new source's own order is untouched.
        expect(
          (await channelDb.loadLineup(b)).items.map((i) => i.durationMs),
        ).toEqual([10_000, 20_000, 30_000, 40_000]);
      });

      test('follows the new source from then on, and no longer the old', async ({
        channelDb,
        defaultTranscodeConfigId,
      }) => {
        const a = await makeSource(channelDb, defaultTranscodeConfigId, 1424);
        const b = await makeSource(channelDb, defaultTranscodeConfigId, 1425, [offline(50_000), offline(60_000)]);
        const mirror = await channelDb.copyChannel(a, false, true);
        await channelDb.changeMirrorSource(mirror.channel.uuid, b);

        await channelDb.saveLineup(b, { items: [offline(50_000), offline(60_000), offline(70_000)] });
        await channelDb.mirrorSyncIdle(b);
        expect((await channelDb.loadLineup(mirror.channel.uuid)).items).toHaveLength(3);

        await channelDb.saveLineup(a, { items: [offline(1_000)] });
        await channelDb.mirrorSyncIdle(a);
        expect((await channelDb.loadLineup(mirror.channel.uuid)).items).toHaveLength(3);
        expect(await poolOf(channelDb, mirror.channel.uuid)).toBe(await poolOf(channelDb, b));
      });

      test('refuses what a new mirror would be refused, and leaves the mirror as it was', async ({
        channelDb,
        defaultTranscodeConfigId,
        drizzle,
      }) => {
        const a = await makeSource(channelDb, defaultTranscodeConfigId, 1426);
        const other = await makeSource(channelDb, defaultTranscodeConfigId, 1427);
        const mirror = await channelDb.copyChannel(a, false, true);
        const otherMirror = await channelDb.copyChannel(other, false, true);
        const scheduled = await channelDb.saveChannel(
          createSaveableChannel(defaultTranscodeConfigId, { name: 'Scheduled', number: 1450 }),
        );
        await channelDb.saveLineup(scheduled.channel.uuid, {
          items: [offline(10_000)],
          schedule: {
            type: 'random', flexPreference: 'distribute', maxDays: 1, padMs: 0,
            padStyle: 'slot', slots: [], randomDistribution: 'uniform', lockWeights: false,
          } as any,
        });
        const alternate = await makeSource(channelDb, defaultTranscodeConfigId, 1451);
        DBAccess.instance.drizzle!
          .update(ChannelTable)
          .set({ alternateOfChannelId: a })
          .where(eq(ChannelTable.uuid, alternate))
          .run();
        void drizzle;
        const before = await poolOf(channelDb, mirror.channel.uuid);

        const refused = async (mirrorId: string, sourceId: string) =>
          expect(channelDb.changeMirrorSource(mirrorId, sourceId)).rejects.toBeInstanceOf(MirrorNotAllowedError);

        await refused(a, other); // not a mirror itself
        await refused(mirror.channel.uuid, mirror.channel.uuid); // itself
        await refused(mirror.channel.uuid, otherMirror.channel.uuid); // another mirror
        await refused(mirror.channel.uuid, scheduled.channel.uuid); // scheduled
        await refused(mirror.channel.uuid, alternate); // an alternate

        // Nothing changed.
        expect((await channelDb.getChannel(mirror.channel.uuid))?.mirrorOfChannelId).toBe(a);
        expect(await poolOf(channelDb, mirror.channel.uuid)).toBe(before);
      });

      test('a channel that does not exist is a plain error, not a refusal', async ({
        channelDb,
        defaultTranscodeConfigId,
      }) => {
        const a = await makeSource(channelDb, defaultTranscodeConfigId, 1430);
        const mirror = await channelDb.copyChannel(a, false, true);

        const unknownSource = channelDb.changeMirrorSource(mirror.channel.uuid, 'no-such-channel');
        await expect(unknownSource).rejects.toThrow(/not found/);
        await expect(unknownSource).rejects.not.toBeInstanceOf(MirrorNotAllowedError);
        await expect(channelDb.changeMirrorSource('no-such-channel', a)).rejects.toThrow(/not found/);
      });
    });

    test('a plain copy of a mirror is an ordinary channel, not another mirror', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const sourceId = await makeSource(channelDb, defaultTranscodeConfigId, 1409);
      const mirror = await channelDb.copyChannel(sourceId, false, true);

      const copy = await channelDb.copyChannel(mirror.channel.uuid);

      expect(copy.channel.mirrorOfChannelId ?? null).toBeNull();
    });

    test('deleting the source turns its mirrors into ordinary channels', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const sourceId = await makeSource(channelDb, defaultTranscodeConfigId, 1410);
      const mirror = await channelDb.copyChannel(sourceId, false, true);

      await channelDb.deleteChannel(sourceId, true);

      const row = await channelDb.getChannel(mirror.channel.uuid);
      expect(row).toBeDefined();
      expect(row?.mirrorOfChannelId ?? null).toBeNull();
      // It keeps the lineup it had.
      const lineup = await channelDb.loadLineup(mirror.channel.uuid);
      expect(lineup.items).toHaveLength(4);
    });

    test('reshuffleMirror reshuffles a mirror and refuses an ordinary channel', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const sourceId = await makeSource(channelDb, defaultTranscodeConfigId, 1411);
      const mirror = await channelDb.copyChannel(sourceId, false, true);

      const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0);
      try {
        expect(await channelDb.reshuffleMirror(mirror.channel.uuid)).toBe(true);
      } finally {
        randomSpy.mockRestore();
      }
      const lineup = await channelDb.loadLineup(mirror.channel.uuid);
      expect(lineup.items.map((i) => i.durationMs)).toEqual([
        20_000, 30_000, 40_000, 10_000,
      ]);

      expect(await channelDb.reshuffleMirror(sourceId)).toBe(false);
    });
  });

  describe('Date ranges (seasonal channels)', () => {
    const christmas = {
      enabled: true,
      startMonth: 12,
      startDay: 1,
      endMonth: 12,
      endDay: 26,
    };

    test('saves a date range and reads it back', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          name: 'Seasonal',
          number: 1700,
          visibilityWindow: christmas,
        }),
      );

      const row = await channelDb.getChannel(created.channel.uuid);

      expect(row?.visibilityWindow).toEqual(christmas);
    });

    test('an update that does not mention it leaves it alone', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const data = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Seasonal',
        number: 1701,
        visibilityWindow: christmas,
      });
      const created = await channelDb.saveChannel(data);

      await channelDb.updateChannel(created.channel.uuid, {
        ...data,
        name: 'Renamed',
        visibilityWindow: undefined,
      });

      const row = await channelDb.getChannel(created.channel.uuid);
      expect(row?.name).toBe('Renamed');
      expect(row?.visibilityWindow).toEqual(christmas);
    });

    test('can be changed, and switched off while keeping its dates', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const data = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Seasonal',
        number: 1702,
        visibilityWindow: christmas,
      });
      const created = await channelDb.saveChannel(data);

      await channelDb.updateChannel(created.channel.uuid, {
        ...data,
        visibilityWindow: { ...christmas, endDay: 31, enabled: false },
      });

      const row = await channelDb.getChannel(created.channel.uuid);
      expect(row?.visibilityWindow).toEqual({ ...christmas, endDay: 31, enabled: false });
    });

    test('a channel saved with the edit form\'s default (off) is shown, not hidden', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const created = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          name: 'Ordinary',
          number: 1703,
          visibilityWindow: { ...christmas, enabled: false },
        }),
      );

      const row = await channelDb.getChannel(created.channel.uuid);

      expect(isChannelHidden(row!)).toBe(false);
    });

    test('a stored range hides the channel today exactly when today is outside it', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const now = new Date();
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      const oneDay = (d: Date) => ({
        enabled: true,
        startMonth: d.getMonth() + 1,
        startDay: d.getDate(),
        endMonth: d.getMonth() + 1,
        endDay: d.getDate(),
      });
      const [today, notYet] = await Promise.all(
        [
          { n: 1704, w: oneDay(now) },
          { n: 1705, w: oneDay(tomorrow) },
        ].map(async ({ n, w }) =>
          channelDb.getChannel(
            (
              await channelDb.saveChannel(
                createSaveableChannel(defaultTranscodeConfigId, {
                  name: `C${n}`,
                  number: n,
                  visibilityWindow: w,
                }),
              )
            ).channel.uuid,
          ),
        ),
      );

      expect(isChannelHidden(today!)).toBe(false);
      expect(isChannelHidden(notYet!)).toBe(true);
    });
  });

  describe('Batch Operations', () => {
    test('should load all lineups', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      // Create multiple channels with lineups
      for (let i = 0; i < 3; i++) {
        const channelData = createSaveableChannel(defaultTranscodeConfigId, {
          name: `Batch Channel ${i}`,
          number: 1400 + i,
        });

        const created = await channelDb.saveChannel(channelData);

        const lineupData = {
          items: [
            {
              type: 'offline' as const,
              durationMs: 30000,
            },
          ],
          startTimeOffsets: [0],
        };

        await channelDb.saveLineup(created.channel.uuid, lineupData);
      }

      const allLineups = await channelDb.loadAllLineupConfigs();
      expect(Object.keys(allLineups).length).toBeGreaterThanOrEqual(3);
    });

    test('should load all raw lineups', async ({
      channelDb,
      defaultTranscodeConfigId,
    }) => {
      const channelData = createSaveableChannel(defaultTranscodeConfigId, {
        name: 'Raw Lineup Channel',
        number: 1500,
      });

      const created = await channelDb.saveChannel(channelData);

      const lineupData = {
        items: [
          {
            type: 'offline' as const,
            durationMs: 30000,
          },
        ],
        startTimeOffsets: [0],
      };

      await channelDb.saveLineup(created.channel.uuid, lineupData);

      const rawLineups = await channelDb.loadAllRawLineups();
      expect(Object.keys(rawLineups).length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('removeProgramsFromAllLineups', () => {
    async function createProgram(drizzle: any, durationMs: number) {
      const programId = v4();
      await drizzle.insert(Program).values({
        uuid: programId,
        duration: durationMs,
        type: 'movie',
        sourceType: 'plex',
        externalKey: faker.string.alphanumeric({ length: 16 }),
        externalSourceId: faker.string.alphanumeric({ length: 16 }),
        title: faker.word.words(3),
        year: 2020,
      });
      return programId;
    }

    test('rewrites matching content items to flex and leaves the rest alone', async ({
      channelDb,
      defaultTranscodeConfigId,
      drizzle,
    }) => {
      const target = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, { number: 810 }),
      );
      const other = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, { number: 811 }),
      );

      const trashedId = await createProgram(drizzle, 30000);
      const keptId = await createProgram(drizzle, 45000);

      await channelDb.saveLineup(target.channel.uuid, {
        items: [
          { type: 'content', id: trashedId, durationMs: 30000 },
          { type: 'content', id: keptId, durationMs: 45000 },
          { type: 'offline', durationMs: 5000 },
          {
            type: 'redirect',
            channel: other.channel.uuid,
            durationMs: 10000,
          },
        ],
      });

      const changed = await channelDb.removeProgramsFromAllLineups(
        new Set([trashedId]),
      );

      expect(changed).toEqual([target.channel.uuid]);

      const lineup = await channelDb.loadLineup(target.channel.uuid, true);
      expect(lineup.items).toHaveLength(4);
      expect(lineup.items[0]).toEqual({ type: 'offline', durationMs: 30000 });
      expect(lineup.items[1]).toEqual({
        type: 'content',
        id: keptId,
        durationMs: 45000,
      });
      expect(lineup.items[2].type).toBe('offline');
      expect(lineup.items[3].type).toBe('redirect');

      // Flex preserves durationMs, so total channel duration is unchanged.
      const channel = await channelDb.getChannel(target.channel.uuid);
      expect(channel?.duration).toBe(90000);
    });

    test('does not rewrite lineups of unaffected channels', async ({
      channelDb,
      defaultTranscodeConfigId,
      drizzle,
    }) => {
      const affected = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, { number: 820 }),
      );
      const untouched = await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, { number: 821 }),
      );

      const trashedId = await createProgram(drizzle, 30000);
      const unrelatedId = await createProgram(drizzle, 30000);

      await channelDb.saveLineup(affected.channel.uuid, {
        items: [{ type: 'content', id: trashedId, durationMs: 30000 }],
      });
      await channelDb.saveLineup(untouched.channel.uuid, {
        items: [{ type: 'content', id: unrelatedId, durationMs: 30000 }],
      });

      const before = await channelDb.loadLineup(untouched.channel.uuid, true);

      const changed = await channelDb.removeProgramsFromAllLineups([trashedId]);

      expect(changed).toEqual([affected.channel.uuid]);

      const after = await channelDb.loadLineup(untouched.channel.uuid, true);
      expect(after.items).toEqual(before.items);
      expect(after.lastUpdated).toBe(before.lastUpdated);
    });

    test('is a no-op for an empty id set', async ({ channelDb }) => {
      expect(await channelDb.removeProgramsFromAllLineups([])).toEqual([]);
      expect(await channelDb.removeProgramsFromAllLineups(new Set())).toEqual(
        [],
      );
    });
  });

  describe('Error Handling', () => {
    test('should return undefined for non-existent channel', async ({
      channelDb,
    }) => {
      const nonExistentId = v4();
      const channel = await channelDb.getChannel(nonExistentId);
      expect(channel).toBeUndefined();
    });

    test('should handle delete of non-existent channel', async ({
      channelDb,
    }) => {
      const nonExistentId = v4();
      // Should not throw
      await expect(
        channelDb.deleteChannel(nonExistentId),
      ).resolves.not.toThrow();
    });

    test('should return null for non-existent channel lineup', async ({
      channelDb,
    }) => {
      const nonExistentId = v4();
      const lineup = await channelDb.loadChannelAndLineup(nonExistentId);
      expect(lineup).toBeNull();
    });
  });
});
