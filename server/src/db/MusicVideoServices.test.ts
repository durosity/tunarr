import { MusicVideoEnrichmentService } from '../services/musicVideo/MusicVideoEnrichmentService.ts';
import { MusicChannelRuleService, MusicRuleError } from '../services/musicVideo/MusicChannelRuleService.ts';
import { CatalogueUnavailableError, type CatalogueClient } from '../services/musicVideo/itunesClient.ts';
import type { CatalogueResult } from '../services/musicVideo/catalogue.ts';
import { loadMusicVideoFiles } from '../services/musicVideo/musicVideoLibrary.ts';
import { lineupPoolSignature } from './lineupUtil.ts';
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

const songResults = (
  artist: string,
  title: string,
  rows: [releaseDate: string, genre: string][],
): CatalogueResult[] =>
  rows.map(([releaseDate, primaryGenreName]) => ({
    artistName: artist,
    trackName: title,
    releaseDate,
    primaryGenreName,
  }));

class FakeCatalogue implements CatalogueClient {
  calls: string[] = [];
  constructor(public responses: Record<string, CatalogueResult[] | Error> = {}) {}
  async searchSongs(artist: string, title: string) {
    const key = `${artist} - ${title}`;
    this.calls.push(key);
    const r = this.responses[key];
    if (r instanceof Error) throw r;
    return r ?? [];
  }
}

const LOSER = songResults('Beck', 'Loser', [
  ['1993-01-01', 'Alternative'],
  ['1993-06-01', 'Alternative'],
  ['1994-01-01', 'Alternative'],
  ['1993-09-01', 'Pop'],
]);
const TEEN_SPIRIT = songResults('Nirvana', 'Smells Like Teen Spirit', [
  ['1991-09-01', 'Rock'],
  ['1991-09-02', 'Rock'],
  ['1991-09-03', 'Rock'],
  ['1991-09-04', 'Alternative'],
  ['1991-09-05', 'Alternative'],
]);
const XMAS = songResults('Slade', 'Merry Xmas Everybody', [
  ['1973-12-01', 'Rock'],
  ['1973-12-02', 'Rock'],
]);
const FIXED = {
  'Beck - Loser': LOSER,
  'Nirvana - Smells Like Teen Spirit': TEEN_SPIRIT,
  'Slade - Merry Xmas Everybody': XMAS,
};

describe('loadMusicVideoFiles', () => {
  test('gives one entry per file, even when a re-match left several programs for it', async ({
    db: _db,
    kysely,
  }) => {
    await addMusicVideo(kysely, 'Beck - Loser.mp4');
    await addMusicVideo(kysely, 'Beck - Loser.mp4'); // the re-matched duplicate
    await addMusicVideo(kysely, 'Nirvana - Smells Like Teen Spirit.mp4');

    const files = loadMusicVideoFiles(DBAccess.instance.drizzle!);

    expect([...files.keys()].sort()).toEqual([
      'beck - loser',
      'nirvana - smells like teen spirit',
    ]);
  });

  test('ignores programs that are missing or have no usable file path', async ({
    db: _db,
    kysely,
  }) => {
    await addMusicVideo(kysely, 'Gone - Missing.mp4', { state: 'missing' });
    await addMusicVideo(kysely, 'No - Path.mp4', { withPath: false });
    await addMusicVideo(kysely, 'Beck - Loser.mp4');

    const files = loadMusicVideoFiles(DBAccess.instance.drizzle!);

    expect([...files.keys()]).toEqual(['beck - loser']);
  });

  test('applies the path filters', async ({ db: _db, kysely }) => {
    await addMusicVideo(kysely, 'Beck - Loser.mp4');
    await addMusicVideo(kysely, 'MTV - Recording.mp4', { folder: CHANNELS });

    const drizzle = DBAccess.instance.drizzle!;
    expect([...loadMusicVideoFiles(drizzle, { pathIncludes: ['/Normal/'] }).keys()]).toEqual(['beck - loser']);
    expect([...loadMusicVideoFiles(drizzle, { pathExcludes: ['/Channels/'] }).keys()]).toEqual(['beck - loser']);
    expect(loadMusicVideoFiles(drizzle).size).toBe(2);
  });
});

describe('MusicVideoEnrichmentService', () => {
  const setup = (channelDb: IChannelDB, responses = FIXED) => {
    const drizzle = DBAccess.instance.drizzle!;
    const rules = new MusicChannelRuleService(drizzle, channelDb as ChannelDB);
    const service = new MusicVideoEnrichmentService(drizzle, rules);
    const catalogue = new FakeCatalogue({ ...responses });
    service.client = catalogue;
    return { service, catalogue, rules };
  };

  const library = async (kysely: Kysely<DB>) => {
    await addMusicVideo(kysely, 'Beck - Loser.mp4');
    await addMusicVideo(kysely, 'Nobody - Unknown Song.mp4');
    await addMusicVideo(kysely, 'The Great Pretender (cover).mp4');
    await addMusicVideo(kysely, 'Slade - Merry Xmas Everybody.mp4');
  };

  test('looks each video up once and records what it finds', async ({
    db: _db,
    kysely,
    channelDb,
  }) => {
    await library(kysely);
    const { service, catalogue } = setup(channelDb);

    expect(service.start()).toEqual({ started: true, total: 4 });
    await service.whenIdle();

    // The unparseable name never goes to the catalogue.
    expect(catalogue.calls.sort()).toEqual([
      'Beck - Loser',
      'Nobody - Unknown Song',
      'Slade - Merry Xmas Everybody',
    ]);
    expect(service.progress).toMatchObject({
      running: false,
      total: 4,
      processed: 4,
      matched: 2,
      unmatched: 1,
      unparseable: 1,
    });

    const rows = await kysely.selectFrom('musicVideoMetadata').selectAll().execute();
    const byKey = Object.fromEntries(rows.map((r) => [r.fileKey, r]));
    expect(byKey['beck - loser']).toMatchObject({ status: 'matched', year: 1993, artist: 'Beck', title: 'Loser' });
    expect(byKey['nobody - unknown song']).toMatchObject({ status: 'unmatched', year: null });
    expect(byKey['the great pretender (cover)']).toMatchObject({ status: 'unparseable' });
  });

  test('a Christmas song is flagged from its name', async ({ db: _db, kysely, channelDb }) => {
    await library(kysely);
    const { service } = setup(channelDb);
    service.start();
    await service.whenIdle();

    const rows = await kysely.selectFrom('musicVideoMetadata').select(['fileKey', 'christmas']).execute();
    expect(Object.fromEntries(rows.map((r) => [r.fileKey, !!r.christmas]))).toMatchObject({
      'slade - merry xmas everybody': true,
      'beck - loser': false,
    });
  });

  test('a second run only does the outstanding work', async ({ db: _db, kysely, channelDb }) => {
    await library(kysely);
    const { service, catalogue } = setup(channelDb);
    service.start();
    await service.whenIdle();
    catalogue.calls.length = 0;

    await addMusicVideo(kysely, 'Nirvana - Smells Like Teen Spirit.mp4');
    expect(service.start()).toEqual({ started: true, total: 1 });
    await service.whenIdle();

    expect(catalogue.calls).toEqual(['Nirvana - Smells Like Teen Spirit']);
  });

  test('retryUnmatched looks again at videos that found nothing, and only those', async ({
    db: _db,
    kysely,
    channelDb,
  }) => {
    await library(kysely);
    const { service, catalogue } = setup(channelDb);
    service.start();
    await service.whenIdle();
    catalogue.calls.length = 0;

    service.start({ retryUnmatched: true });
    await service.whenIdle();

    expect(catalogue.calls).toEqual(['Nobody - Unknown Song']);
  });

  test('an unreachable catalogue stops the run WITHOUT marking anything unmatched, and the next run resumes', async ({
    db: _db,
    kysely,
    channelDb,
  }) => {
    await addMusicVideo(kysely, 'Beck - Loser.mp4');
    await addMusicVideo(kysely, 'Nirvana - Smells Like Teen Spirit.mp4');
    const { service, catalogue } = setup(channelDb);

    // Videos are looked up in database order, so don't assume which goes
    // first: let the first lookup work and the second fail.
    const working = catalogue.searchSongs.bind(catalogue);
    let calls = 0;
    service.client = {
      searchSongs: async (artist, title) => {
        if (++calls === 2) {
          throw new CatalogueUnavailableError('rate limited');
        }
        return working(artist, title);
      },
    };

    service.start();
    await service.whenIdle();

    expect(service.progress.error).toMatch(/rate limited/);
    const rows = await kysely
      .selectFrom('musicVideoMetadata')
      .select(['fileKey', 'status'])
      .execute();
    // The first lookup is kept; the one that failed has NO row, rather than
    // a false "unmatched" that would hide it from future runs.
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('matched');

    // Next run, catalogue back: it does only the one that's left.
    service.client = catalogue;
    catalogue.calls.length = 0;
    service.start();
    await service.whenIdle();
    expect(catalogue.calls).toHaveLength(1);
    expect(service.progress.error).toBeUndefined();
    expect(
      await kysely.selectFrom('musicVideoMetadata').select('fileKey').execute(),
    ).toHaveLength(2);
  });

  test('respects the path filters', async ({ db: _db, kysely, channelDb }) => {
    await addMusicVideo(kysely, 'Beck - Loser.mp4');
    await addMusicVideo(kysely, 'MTV - Recording.mp4', { folder: CHANNELS });
    const { service, catalogue } = setup(channelDb);

    expect(service.start({ pathIncludes: ['/Normal/'] }).total).toBe(1);
    await service.whenIdle();

    expect(catalogue.calls).toEqual(['Beck - Loser']);
  });

  test('does not start a second run while one is going', async ({ db: _db, kysely, channelDb }) => {
    await library(kysely);
    const { service } = setup(channelDb);

    expect(service.start().started).toBe(true);
    expect(service.start().started).toBe(false);
    await service.whenIdle();
  });

  test('reports where things stand', async ({ db: _db, kysely, channelDb }) => {
    await library(kysely);
    await addMusicVideo(kysely, 'Nirvana - Smells Like Teen Spirit.mp4'); // not yet looked up
    const { service } = setup(channelDb);
    service.start({ pathIncludes: ['/Normal/'] });
    await service.whenIdle();
    // The run above covered all five; add one more that it hasn't seen.
    await addMusicVideo(kysely, 'Late - Arrival.mp4');

    const report = service.report({ pathIncludes: ['/Normal/'] });

    expect(report).toMatchObject({
      files: 6,
      matched: 3,
      unmatched: 1,
      unparseable: 1,
      pending: 1,
      christmas: 1,
    });
    expect(report.decades).toEqual({ '1990': 2, '1970': 1 });
    // Teen Spirit is both rock and indie/alt; Loser is indie/alt only.
    expect(report.genres).toMatchObject({ rock: 2, indie_alt: 2 });
    expect(report.unmatchedSample).toContain('nobody - unknown song');
  });
});

/** The programs a channel is linked to, which the guide and player read. */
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

describe('MusicChannelRuleService', () => {
  const setup = async (channelDb: IChannelDB, kysely: Kysely<DB>) => {
    const drizzle = DBAccess.instance.drizzle!;
    const rules = new MusicChannelRuleService(drizzle, channelDb as ChannelDB);
    const service = new MusicVideoEnrichmentService(drizzle, rules);
    service.client = new FakeCatalogue({ ...FIXED });
    const ids = {
      loser: await addMusicVideo(kysely, 'Beck - Loser.mp4'),
      teen: await addMusicVideo(kysely, 'Nirvana - Smells Like Teen Spirit.mp4'),
      xmas: await addMusicVideo(kysely, 'Slade - Merry Xmas Everybody.mp4'),
      unknown: await addMusicVideo(kysely, 'Nobody - Unknown Song.mp4'),
      recording: await addMusicVideo(kysely, 'MTV - Recording.mp4', { folder: CHANNELS }),
    };
    service.start();
    await service.whenIdle();
    return { rules, service, ids };
  };

  const channelWith = async (
    channelDb: IChannelDB,
    transcode: string,
    number: number,
    musicRule: import('@tunarr/types/schemas').MusicChannelRule,
  ) =>
    (await channelDb.saveChannel(
      createSaveableChannel(transcode, { name: `Rule ${number}`, number, musicRule }),
    )).channel.uuid;

  const ids = async (channelDb: IChannelDB, channelId: string) =>
    (await channelDb.loadLineup(channelId)).items.map((i) => (i.type === 'content' ? i.id : i.type));

  test('builds a decade channel from the matching videos only', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules, ids: p } = await setup(channelDb, kysely);
    const nineties = await channelWith(channelDb, defaultTranscodeConfigId, 1500, {
      decades: [1990],
      pathIncludes: ['/Normal/'],
    });

    const result = await rules.rebuildChannel(nineties);

    expect(result).toMatchObject({ matched: 2, changed: true });
    expect((await ids(channelDb, nineties)).sort()).toEqual([p.loser, p.teen].sort());
  });

  test("a rule channel's videos are linked to it, not just listed in its lineup", async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules, ids: p } = await setup(channelDb, kysely);
    const nineties = await channelWith(channelDb, defaultTranscodeConfigId, 1530, {
      decades: [1990],
      pathIncludes: ['/Normal/'],
    });

    await rules.rebuildChannel(nineties);

    // Without these links the guide and the player see an empty channel.
    expect(await linkedPrograms(kysely, nineties)).toEqual([p.loser, p.teen].sort());
  });

  test('links follow a rebuild: a video that drops out is unlinked, a new one is linked', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules, service } = await setup(channelDb, kysely);
    const mix = await channelWith(channelDb, defaultTranscodeConfigId, 1531, { pathIncludes: ['/Normal/'] });
    await rules.rebuildChannel(mix);
    const before = await linkedPrograms(kysely, mix);

    const newId = await addMusicVideo(kysely, 'Late - Arrival.mp4');
    service.start();
    await service.whenIdle();

    const after = await linkedPrograms(kysely, mix);
    expect(after).toContain(newId);
    expect(after).toHaveLength(before.length + 1);
  });

  test('a song with two genres is on both genre channels', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules, ids: p } = await setup(channelDb, kysely);
    const rock = await channelWith(channelDb, defaultTranscodeConfigId, 1501, { genres: ['rock'], pathIncludes: ['/Normal/'] });
    const indie = await channelWith(channelDb, defaultTranscodeConfigId, 1502, { genres: ['indie_alt'], pathIncludes: ['/Normal/'] });

    await rules.rebuildAll();

    expect(await ids(channelDb, rock)).toContain(p.teen);
    expect(await ids(channelDb, indie)).toEqual(expect.arrayContaining([p.teen, p.loser]));
    expect(await ids(channelDb, rock)).not.toContain(p.loser);
  });

  test('a Mix takes everything in the folder except Christmas, matched or not', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules, ids: p } = await setup(channelDb, kysely);
    const mix = await channelWith(channelDb, defaultTranscodeConfigId, 1503, { pathIncludes: ['/Normal/'] });

    await rules.rebuildChannel(mix);

    expect((await ids(channelDb, mix)).sort()).toEqual([p.loser, p.teen, p.unknown].sort());
  });

  test('Christmas never appears on a rule channel', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules, ids: p } = await setup(channelDb, kysely);
    const seventies = await channelWith(channelDb, defaultTranscodeConfigId, 1504, { decades: [1970], genres: ['rock'] });

    const result = await rules.rebuildChannel(seventies);

    // Slade is a 1970s rock song, but a Christmas one.
    expect(result.matched).toBe(0);
    expect(await ids(channelDb, seventies)).not.toContain(p.xmas);
  });

  test('keeps the order when nothing changed, and reshuffles when asked', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules } = await setup(channelDb, kysely);
    const mix = await channelWith(channelDb, defaultTranscodeConfigId, 1505, { pathIncludes: ['/Normal/'] });
    await rules.rebuildChannel(mix);
    const before = await ids(channelDb, mix);

    const again = await rules.rebuildChannel(mix);
    expect(again).toMatchObject({ changed: false, note: 'Already up to date.' });
    expect(await ids(channelDb, mix)).toEqual(before);

    const forced = await rules.rebuildChannel(mix, { reshuffle: true });
    expect(forced.changed).toBe(true);
    expect((await ids(channelDb, mix)).sort()).toEqual([...before].sort());
  });

  test('picks up a new matching video', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules, service } = await setup(channelDb, kysely);
    const nineties = await channelWith(channelDb, defaultTranscodeConfigId, 1506, { decades: [1990], pathIncludes: ['/Normal/'] });
    await rules.rebuildChannel(nineties);

    (service.client as FakeCatalogue).responses['Beck - Loser'] = LOSER;
    const newId = await addMusicVideo(kysely, 'Beck - Where Its At.mp4');
    (service.client as FakeCatalogue).responses['Beck - Where Its At'] = songResults('Beck', 'Where Its At', [
      ['1996-01-01', 'Alternative'], ['1996-02-01', 'Alternative'],
    ]);
    service.start();
    await service.whenIdle(); // finishing a run rebuilds rule channels itself

    expect(await ids(channelDb, nineties)).toContain(newId);
  });

  test('leaves a channel alone when nothing matches yet, rather than emptying it', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules } = await setup(channelDb, kysely);
    const sixties = await channelWith(channelDb, defaultTranscodeConfigId, 1507, { decades: [1960], pathIncludes: ['/Normal/'] });
    await channelDb.saveLineup(sixties, { items: [{ type: 'offline', durationMs: 5_000 }] });

    const result = await rules.rebuildChannel(sixties);

    expect(result).toMatchObject({ matched: 0, changed: false });
    expect(result.note).toMatch(/Nothing matches/);
    expect((await channelDb.loadLineup(sixties)).items).toHaveLength(1);
  });

  test('refuses a rule that would take every video there is', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules } = await setup(channelDb, kysely);
    const nothing = await channelWith(channelDb, defaultTranscodeConfigId, 1508, { pathExcludes: ['/Channels/'] });

    await expect(rules.rebuildChannel(nothing)).rejects.toBeInstanceOf(MusicRuleError);
  });

  test('a channel saved with an EMPTY rule, as the edit form sends, is an ordinary channel', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    await setup(channelDb, kysely);
    const empty = (
      await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          number: 1520,
          musicRule: { decades: [], genres: [], pathIncludes: [], pathExcludes: [] },
        }),
      )
    ).channel.uuid;

    const row = await channelDb.getChannel(empty);

    expect(row?.musicRule ?? null).toBeNull();
  });

  test('refuses a channel with no rule', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules } = await setup(channelDb, kysely);
    const plain = (await channelDb.saveChannel(createSaveableChannel(defaultTranscodeConfigId, { number: 1509 }))).channel.uuid;

    await expect(rules.rebuildChannel(plain)).rejects.toBeInstanceOf(MusicRuleError);
  });

  test('a rule channel can be mirrored, and the mirror follows its rebuilds', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules, ids: p } = await setup(channelDb, kysely);
    const mix = await channelWith(channelDb, defaultTranscodeConfigId, 1510, { pathIncludes: ['/Normal/'] });
    await rules.rebuildChannel(mix);
    const mirror = await channelDb.copyChannel(mix, false, true);

    const newId = await addMusicVideo(kysely, 'Late - Arrival.mp4');
    await rules.rebuildChannel(mix);
    await channelDb.mirrorSyncIdle(mix);

    expect(lineupPoolSignature((await channelDb.loadLineup(mirror.channel.uuid)).items)).toBe(
      lineupPoolSignature((await channelDb.loadLineup(mix)).items),
    );
    expect(await ids(channelDb, mirror.channel.uuid)).toContain(newId);
    expect(await ids(channelDb, mirror.channel.uuid)).toContain(p.loser);
    // ...and linked to the mirror, or it would list a video it can't show.
    expect(await linkedPrograms(kysely, mirror.channel.uuid)).toContain(newId);
    expect(await linkedPrograms(kysely, mirror.channel.uuid)).toEqual(
      await linkedPrograms(kysely, mix),
    );
  });
});
