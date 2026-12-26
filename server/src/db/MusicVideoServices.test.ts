import { MusicVideoEnrichmentService } from '../services/musicVideo/MusicVideoEnrichmentService.ts';
import { MusicChannelRuleService, MusicRuleError } from '../services/musicVideo/MusicChannelRuleService.ts';
import { CatalogueUnavailableError, type CatalogueClient } from '../services/musicVideo/itunesClient.ts';
import type { RecordingClient } from '../services/musicVideo/musicBrainzClient.ts';
import { MusicVideoReviewService, ReviewError } from '../services/musicVideo/MusicVideoReviewService.ts';
import type { CatalogueResult } from '../services/musicVideo/catalogue.ts';
import { loadMusicVideoFiles } from '../services/musicVideo/musicVideoLibrary.ts';
import { lineupPoolSignature } from './lineupUtil.ts';
import { MusicVideoMetadata } from './schema/MusicVideoMetadata.ts';
import { AdBreakApplicationService } from '../services/AdBreakApplicationService.ts';
import { MusicLibraryRefreshService } from '../services/musicVideo/MusicLibraryRefreshService.ts';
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
import { MusicVideoTagService } from '../services/musicVideo/MusicVideoTagService.ts';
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

/** MusicBrainz's answer for a song: first-release years. */
const recordingResults = (artist: string, title: string, years: number[]): CatalogueResult[] =>
  years.map((y) => ({ artistName: artist, trackName: title, releaseDate: `${y}-01-01` }));

class FakeRecordings implements RecordingClient {
  calls: string[] = [];
  constructor(public responses: Record<string, CatalogueResult[] | Error> = {}) {}
  async searchRecordings(artist: string, title: string) {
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
// By default MusicBrainz agrees with iTunes, so years are trusted.
const RECORDINGS = {
  'Beck - Loser': recordingResults('Beck', 'Loser', [1993, 1993, 1994]),
  'Nirvana - Smells Like Teen Spirit': recordingResults('Nirvana', 'Smells Like Teen Spirit', [1991, 1991, 1992]),
  'Slade - Merry Xmas Everybody': recordingResults('Slade', 'Merry Xmas Everybody', [1973, 1973]),
};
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

  test('leaves out duplicates and videos still waiting to be processed', async ({
    db: _db,
    kysely,
  }) => {
    await addMusicVideo(kysely, 'Beck - Loser - 1993.mp4');
    await addMusicVideo(kysely, 'Beck - Loser - 1993 (DUPLICATE).mp4');
    await addMusicVideo(kysely, 'Beck - Loser - 1993 (DUPLICATE2).mp4'); // more copies are numbered
    await addMusicVideo(kysely, 'Pending - Song.avi', {
      folder: `${NORMAL}To be processed later/`,
    });

    const files = loadMusicVideoFiles(DBAccess.instance.drizzle!);

    expect([...files.keys()]).toEqual(['beck - loser - 1993']);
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
    const recordings = new FakeRecordings({ ...RECORDINGS });
    service.recordings = recordings;
    return { service, catalogue, recordings, rules };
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
    service.recordings = new FakeRecordings({ ...RECORDINGS });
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
    (service.recordings as FakeRecordings).responses['Beck - Where Its At'] = recordingResults('Beck', 'Where Its At', [1996, 1996]);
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


describe('the second-source year check', () => {
  const setup = (channelDb: IChannelDB) => {
    const drizzle = DBAccess.instance.drizzle!;
    const rules = new MusicChannelRuleService(drizzle, channelDb as ChannelDB);
    const service = new MusicVideoEnrichmentService(drizzle, rules);
    const catalogue = new FakeCatalogue({ ...FIXED });
    const recordings = new FakeRecordings({ ...RECORDINGS });
    service.client = catalogue;
    service.recordings = recordings;
    return { service, catalogue, recordings, rules };
  };

  const rowOf = async (kysely: Kysely<DB>, key: string) =>
    kysely.selectFrom('musicVideoMetadata').selectAll().where('fileKey', '=', key).executeTakeFirstOrThrow();

  test('checks every matched video against MusicBrainz, and only those', async ({
    db: _db, kysely, channelDb,
  }) => {
    await addMusicVideo(kysely, 'Beck - Loser.mp4');
    await addMusicVideo(kysely, 'Nobody - Unknown Song.mp4'); // iTunes finds nothing
    await addMusicVideo(kysely, 'The Great Pretender (cover).mp4'); // unparseable
    const { service, recordings } = setup(channelDb);

    service.start();
    await service.whenIdle();

    expect(recordings.calls).toEqual(['Beck - Loser']);
    expect(service.progress.crossChecked).toBe(1);
    const loser = await rowOf(kysely, 'beck - loser');
    expect(loser).toMatchObject({ year: 1993, yearMusicbrainz: 1993 });
    expect(loser.musicbrainzCheckedAt).not.toBeNull();
  });

  test('a year the sources disagree on still uses iTunes\'s year, so the video is on that decade, the genre channels and the Mix', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const loser = await addMusicVideo(kysely, 'Beck - Loser.mp4');
    const { service, recordings, rules } = setup(channelDb);
    // iTunes says 1993, MusicBrainz says it's a 1984 song. The two disagree, so
    // the year is unconfirmed, but iTunes's is the one used.
    recordings.responses['Beck - Loser'] = recordingResults('Beck', 'Loser', [1984, 1984, 1985]);
    service.start();
    await service.whenIdle();

    const make = async (number: number, rule: import('@tunarr/types/schemas').MusicChannelRule) =>
      (await channelDb.saveChannel(createSaveableChannel(defaultTranscodeConfigId, { name: `R${number}`, number, musicRule: rule }))).channel.uuid;
    const nineties = await make(1600, { decades: [1990], pathIncludes: ['/Normal/'] });
    const eighties = await make(1601, { decades: [1980], pathIncludes: ['/Normal/'] });
    const indie = await make(1602, { genres: ['indie_alt'], pathIncludes: ['/Normal/'] });
    const mix = await make(1603, { pathIncludes: ['/Normal/'] });
    await rules.rebuildAll();

    const idsOf = async (id: string) => (await channelDb.loadLineup(id)).items.map((i) => (i.type === 'content' ? i.id : ''));
    expect(await idsOf(nineties)).toContain(loser); // iTunes's 1993
    expect(await idsOf(eighties)).not.toContain(loser); // MusicBrainz's 1984 is never used on its own
    expect(await idsOf(indie)).toContain(loser);
    expect(await idsOf(mix)).toContain(loser);
  });

  test('MusicBrainz finding nothing is recorded, so it is not asked again, and the year is unconfirmed', async ({
    db: _db, kysely, channelDb,
  }) => {
    await addMusicVideo(kysely, 'Beck - Loser.mp4');
    const { service, recordings } = setup(channelDb);
    recordings.responses['Beck - Loser'] = [];

    service.start();
    await service.whenIdle();
    const row = await rowOf(kysely, 'beck - loser');
    expect(row.yearMusicbrainz).toBeNull();
    expect(row.musicbrainzCheckedAt).not.toBeNull();

    recordings.calls.length = 0;
    expect(service.start().total).toBe(0);
    expect(recordings.calls).toEqual([]);
  });

  test('an outage at the second source leaves the check outstanding and keeps the iTunes result', async ({
    db: _db, kysely, channelDb,
  }) => {
    await addMusicVideo(kysely, 'Beck - Loser.mp4');
    const { service, catalogue, recordings } = setup(channelDb);
    recordings.responses['Beck - Loser'] = new CatalogueUnavailableError('MusicBrainz is overloaded');

    service.start();
    await service.whenIdle();

    // It isn't treated as a failure of the run, or as "found nothing".
    expect(service.progress).toMatchObject({ deferred: 1, crossChecked: 0 });
    expect(service.progress.error).toBeUndefined();
    const row = await rowOf(kysely, 'beck - loser');
    expect(row).toMatchObject({ status: 'matched', year: 1993, musicbrainzCheckedAt: null });

    recordings.responses['Beck - Loser'] = RECORDINGS['Beck - Loser'];
    catalogue.calls.length = 0;
    recordings.calls.length = 0;
    service.start();
    await service.whenIdle();

    expect(catalogue.calls).toEqual([]); // iTunes isn't asked a second time
    expect(recordings.calls).toEqual(['Beck - Loser']);
    expect((await rowOf(kysely, 'beck - loser')).yearMusicbrainz).toBe(1993);
  });

  test('one failed check does not stop the run: the others are still checked', async ({
    db: _db, kysely, channelDb,
  }) => {
    await addMusicVideo(kysely, 'Beck - Loser.mp4');
    await addMusicVideo(kysely, 'Nirvana - Smells Like Teen Spirit.mp4');
    await addMusicVideo(kysely, 'Slade - Merry Xmas Everybody.mp4');
    const { service, recordings } = setup(channelDb);
    let calls = 0;
    const real = recordings.searchRecordings.bind(recordings);
    service.recordings = {
      searchRecordings: async (artist, title) => {
        if (++calls === 1) throw new CatalogueUnavailableError('busy');
        return real(artist, title);
      },
    };

    service.start();
    await service.whenIdle();

    expect(service.progress).toMatchObject({ crossChecked: 2, deferred: 1 });
    expect(service.progress.error).toBeUndefined();
    const checked = await kysely.selectFrom('musicVideoMetadata').select('musicbrainzCheckedAt').execute();
    expect(checked.filter((r) => r.musicbrainzCheckedAt !== null)).toHaveLength(2);
  });

  test('several failures in a row make it wait, then carry on', async ({
    db: _db, kysely, channelDb,
  }) => {
    for (const name of ['Beck - Loser', 'Nirvana - Smells Like Teen Spirit', 'Slade - Merry Xmas Everybody']) {
      await addMusicVideo(kysely, `${name}.mp4`);
    }
    const { service, recordings } = setup(channelDb);
    service.failuresBeforeCoolOff = 2;
    service.coolOffMs = 600_000;
    const waits: number[] = [];
    service.sleep = async (ms) => {
      waits.push(ms);
    };
    let calls = 0;
    const real = recordings.searchRecordings.bind(recordings);
    service.recordings = {
      searchRecordings: async (artist, title) => {
        if (++calls <= 2) throw new CatalogueUnavailableError('busy');
        return real(artist, title);
      },
    };

    service.start();
    await service.whenIdle();

    expect(waits).toEqual([600_000]); // waited once, after the second failure
    expect(service.progress).toMatchObject({ crossChecked: 1, deferred: 2 });
    expect(service.progress.pausedUntil).toBeUndefined();
    expect(service.progress.error).toBeUndefined();
  });

  test('gives up after about an hour of continuous failure, and says so', async ({
    db: _db, kysely, channelDb,
  }) => {
    for (let i = 0; i < 6; i++) {
      await addMusicVideo(kysely, `Artist${i} - Song${i}.mp4`);
    }
    const { service, catalogue, recordings } = setup(channelDb);
    for (let i = 0; i < 6; i++) {
      catalogue.responses[`Artist${i} - Song${i}`] = songResults(`Artist${i}`, `Song${i}`, [['1990-01-01', 'Pop'], ['1990-02-01', 'Pop']]);
    }
    service.failuresBeforeCoolOff = 1;
    service.maxCoolOffs = 2;
    const waits: number[] = [];
    service.sleep = async (ms) => {
      waits.push(ms);
    };
    service.recordings = { searchRecordings: async () => { throw new CatalogueUnavailableError('busy'); } };
    void recordings;

    service.start();
    await service.whenIdle();

    expect(waits).toHaveLength(2);
    expect(service.progress.error).toMatch(/unavailable/i);
    expect(service.progress.running).toBe(false);
    // What the first source found is kept, with the checks still outstanding.
    const rows = await kysely.selectFrom('musicVideoMetadata').select(['status', 'musicbrainzCheckedAt']).execute();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.status === 'matched' && r.musicbrainzCheckedAt === null)).toBe(true);
  });

  test('stopping while it waits ends the run promptly', async ({
    db: _db, kysely, channelDb,
  }) => {
    await addMusicVideo(kysely, 'Beck - Loser.mp4');
    await addMusicVideo(kysely, 'Nirvana - Smells Like Teen Spirit.mp4');
    const { service } = setup(channelDb);
    service.failuresBeforeCoolOff = 1;
    service.coolOffMs = 60 * 60_000; // an hour: the test can only pass if stop() cuts it short
    service.recordings = { searchRecordings: async () => { throw new CatalogueUnavailableError('busy'); } };

    service.start();
    await new Promise((r) => setTimeout(r, 50));
    expect(service.progress.pausedUntil).toBeGreaterThan(Date.now());
    expect(service.stop()).toBe(true);
    await service.whenIdle();

    expect(service.progress).toMatchObject({ running: false, stopped: true });
    expect(service.progress.pausedUntil).toBeUndefined();
  });

  test('a video looked up before the check existed only needs the check', async ({
    db: _db, kysely, channelDb,
  }) => {
    await addMusicVideo(kysely, 'Beck - Loser.mp4');
    // As left by the first version: iTunes's year and genres, no second source.
    DBAccess.instance.drizzle!.insert(MusicVideoMetadata).values({
      fileKey: 'beck - loser',
      artist: 'Beck',
      title: 'Loser',
      year: 1993,
      genres: [{ genre: 'Alternative', votes: 4 }],
      matchCount: 4,
      christmas: false,
      status: 'matched',
      source: 'itunes',
      lookedUpAt: 1,
    }).run();
    const { service, catalogue, recordings } = setup(channelDb);

    expect(service.start().total).toBe(1);
    await service.whenIdle();

    expect(catalogue.calls).toEqual([]);
    expect(recordings.calls).toEqual(['Beck - Loser']);
    expect(await rowOf(kysely, 'beck - loser')).toMatchObject({ yearMusicbrainz: 1993 });
  });

  test('the report counts the years in use, and how many of them are confirmed', async ({
    db: _db, kysely, channelDb,
  }) => {
    await addMusicVideo(kysely, 'Beck - Loser.mp4');
    await addMusicVideo(kysely, 'Nirvana - Smells Like Teen Spirit.mp4');
    const { service, recordings } = setup(channelDb);
    recordings.responses['Nirvana - Smells Like Teen Spirit'] = recordingResults('Nirvana', 'Smells Like Teen Spirit', [2009, 2009, 2010]);
    service.start();
    await service.whenIdle();

    const report = service.report();

    // One year confirmed by both sources, one not: but both are in use.
    expect(report.years).toMatchObject({ agreed: 1, disputed: 1 });
    expect(report.decades).toEqual({ '1990': 2 });
  });
});

describe('MusicVideoReviewService', () => {
  const setup = async (channelDb: IChannelDB, kysely: Kysely<DB>) => {
    const drizzle = DBAccess.instance.drizzle!;
    const rules = new MusicChannelRuleService(drizzle, channelDb as ChannelDB);
    const enrichment = new MusicVideoEnrichmentService(drizzle, rules);
    const catalogue = new FakeCatalogue({ ...FIXED });
    const recordings = new FakeRecordings({ ...RECORDINGS });
    enrichment.client = catalogue;
    enrichment.recordings = recordings;
    // Loser: the sources disagree. Teen Spirit: they agree. Nobody: found nothing.
    recordings.responses['Beck - Loser'] = recordingResults('Beck', 'Loser', [1984, 1984, 1985]);
    const ids = {
      loser: await addMusicVideo(kysely, 'Beck - Loser.mp4'),
      teen: await addMusicVideo(kysely, 'Nirvana - Smells Like Teen Spirit.mp4'),
      unknown: await addMusicVideo(kysely, 'Nobody - Unknown Song.mp4'),
      pretender: await addMusicVideo(kysely, 'The Great Pretender (cover).mp4'),
      xmas: await addMusicVideo(kysely, 'Slade - Merry Xmas Everybody.mp4'),
    };
    enrichment.start();
    await enrichment.whenIdle();
    const review = new MusicVideoReviewService(drizzle, rules);
    return { review, rules, enrichment, catalogue, recordings, ids };
  };

  const keys = (r: { items: { fileKey: string }[] }) => r.items.map((i) => i.fileKey);

  test('"attention" lists what could not be trusted and has not been corrected', async ({
    db: _db, kysely, channelDb,
  }) => {
    const { review } = await setup(channelDb, kysely);

    expect(keys(review.list()).sort()).toEqual([
      'beck - loser', // years disputed
      'nobody - unknown song', // found nothing
      'the great pretender (cover)', // name can't be split
    ]);
  });

  test('explains why: each source\'s year, the year used and the reason', async ({
    db: _db, kysely, channelDb,
  }) => {
    const { review } = await setup(channelDb, kysely);

    const loser = review.list({ search: 'loser' }).items[0]!;

    expect(loser).toMatchObject({
      fileName: 'Beck - Loser.mp4',
      artist: 'Beck',
      title: 'Loser',
      yearItunes: 1993,
      yearMusicbrainz: 1984,
      year: 1993, // iTunes's, in use but unconfirmed
      yearBasis: 'disputed',
      buckets: ['indie_alt'],
      needsAttention: true,
    });
  });

  test('"unverified" is the years in use that nothing confirmed; "noyear" is those with none', async ({
    db: _db, kysely, channelDb,
  }) => {
    const { review } = await setup(channelDb, kysely);

    // Loser: iTunes 1993, MusicBrainz 1984 -> used but unconfirmed.
    expect(keys(review.list({ filter: 'unverified' }))).toEqual(['beck - loser']);
    // Nothing found / name can't be split: no year at all.
    expect(keys(review.list({ filter: 'noyear' })).sort()).toEqual([
      'nobody - unknown song',
      'the great pretender (cover)',
    ]);
  });

  test('confirming a year (setting it to what is shown) takes it off the unverified list', async ({
    db: _db, kysely, channelDb,
  }) => {
    const { review } = await setup(channelDb, kysely);
    const shown = review.list({ filter: 'unverified' }).items[0]!;
    expect(shown.year).toBe(1993);

    review.setOverride(shown.fileKey, { overrideYear: shown.year });

    expect(keys(review.list({ filter: 'unverified' }))).toEqual([]);
    expect(review.list({ filter: 'overridden' }).items[0]).toMatchObject({ yearBasis: 'override', year: 1993 });
  });

  test('"all" lists everything, searching narrows it, and paging works', async ({
    db: _db, kysely, channelDb,
  }) => {
    const { review } = await setup(channelDb, kysely);

    expect(review.list({ filter: 'all' }).total).toBe(5);
    expect(keys(review.list({ filter: 'all', search: 'NIRVANA' }))).toEqual(['nirvana - smells like teen spirit']);
    const page1 = review.list({ filter: 'all', limit: 2, offset: 0 });
    const page2 = review.list({ filter: 'all', limit: 2, offset: 2 });
    expect(page1.total).toBe(5);
    expect([...keys(page1), ...keys(page2)]).toHaveLength(4);
    expect(new Set([...keys(page1), ...keys(page2)]).size).toBe(4);
  });

  test('a correction replaces what was looked up, and takes the video off the attention list', async ({
    db: _db, kysely, channelDb,
  }) => {
    const { review } = await setup(channelDb, kysely);

    const item = review.setOverride('beck - loser', { overrideYear: 1993 });

    expect(item).toMatchObject({ year: 1993, yearBasis: 'override', overrideYear: 1993, needsAttention: false });
    expect(keys(review.list())).not.toContain('beck - loser');
    expect(keys(review.list({ filter: 'overridden' }))).toEqual(['beck - loser']);
  });

  test('a correction takes effect on rule channels, moving a video to the right decade', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { review, rules, ids } = await setup(channelDb, kysely);
    const make = async (number: number, decade: number) =>
      (await channelDb.saveChannel(createSaveableChannel(defaultTranscodeConfigId, {
        name: `D${decade}`, number, musicRule: { decades: [decade], pathIncludes: ['/Normal/'] },
      }))).channel.uuid;
    const nineties = await make(1610, 1990);
    const eighties = await make(1611, 1980);
    await rules.rebuildAll();
    const idsOf = async (id: string) => (await channelDb.loadLineup(id)).items.map((i) => (i.type === 'content' ? i.id : ''));
    // iTunes says 1993 and MusicBrainz disagrees: iTunes's year is used.
    expect(await idsOf(nineties)).toContain(ids.loser);
    expect(await idsOf(eighties)).not.toContain(ids.loser);

    // The person decides it really is a 1984 song.
    review.setOverride('beck - loser', { overrideYear: 1984 });
    await review.whenIdle();

    expect(await idsOf(nineties)).not.toContain(ids.loser);
    expect(await idsOf(eighties)).toContain(ids.loser);
  });

  test('a video nothing was found for can be given a year and genres by hand', async ({
    db: _db, kysely, channelDb,
  }) => {
    const { review } = await setup(channelDb, kysely);

    const item = review.setOverride('nobody - unknown song', {
      overrideYear: 1977,
      overrideGenres: ['rock', 'pop'],
    });

    expect(item).toMatchObject({ year: 1977, buckets: ['rock', 'pop'], needsAttention: false });
  });

  test('a video nobody has looked up yet can be corrected too', async ({
    db: _db, kysely, channelDb,
  }) => {
    const { review } = await setup(channelDb, kysely);
    await addMusicVideo(kysely, 'Late - Arrival.mp4');
    expect(review.list({ filter: 'all', search: 'late' }).items[0]).toMatchObject({ lookedUp: false });

    const item = review.setOverride('late - arrival', { overrideYear: 1999 });

    expect(item).toMatchObject({ lookedUp: true, year: 1999, artist: 'Late', title: 'Arrival' });
  });

  test('changing one field leaves the others alone, and null clears a correction', async ({
    db: _db, kysely, channelDb,
  }) => {
    const { review } = await setup(channelDb, kysely);
    review.setOverride('beck - loser', { overrideYear: 1993 });

    const genresOnly = review.setOverride('beck - loser', { overrideGenres: ['country'] });
    expect(genresOnly).toMatchObject({ overrideYear: 1993, overrideGenres: ['country'] });

    const cleared = review.setOverride('beck - loser', { overrideYear: null });
    expect(cleared).toMatchObject({ overrideYear: null, yearBasis: 'disputed', overrideGenres: ['country'] });
  });

  test('a correction survives a fresh lookup of the same video', async ({
    db: _db, kysely, channelDb,
  }) => {
    const { review, enrichment, catalogue } = await setup(channelDb, kysely);
    review.setOverride('nobody - unknown song', { overrideYear: 1977 });
    // Now the catalogue knows the song.
    catalogue.responses['Nobody - Unknown Song'] = songResults('Nobody', 'Unknown Song', [
      ['2001-01-01', 'Pop'], ['2001-02-01', 'Pop'],
    ]);

    enrichment.start({ retryUnmatched: true });
    await enrichment.whenIdle();

    const item = review.list({ filter: 'all', search: 'unknown' }).items[0]!;
    expect(item).toMatchObject({ status: 'matched', yearItunes: 2001, overrideYear: 1977, year: 1977 });
  });

  test('Christmas can be set either way', async ({ db: _db, kysely, channelDb }) => {
    const { review } = await setup(channelDb, kysely);

    expect(review.list({ filter: 'all', search: 'slade' }).items[0]).toMatchObject({ christmas: true });
    expect(review.setOverride('slade - merry xmas everybody', { overrideChristmas: false }).christmas).toBe(false);
    expect(review.setOverride('beck - loser', { overrideChristmas: true }).christmas).toBe(true);
  });

  test('refuses a video that is not in the library, and an empty correction', async ({
    db: _db, kysely, channelDb,
  }) => {
    const { review } = await setup(channelDb, kysely);

    expect(() => review.setOverride('no such video', { overrideYear: 1990 })).toThrow(ReviewError);
    expect(() => review.setOverride('beck - loser', {})).toThrow(/nothing to change/);
  });
});


describe('AdBreakApplicationService', () => {
  const setupAds = async (
    channelDb: IChannelDB,
    kysely: Kysely<DB>,
    defaultTranscodeConfigId: string,
    config: object,
  ) => {
    const videos = [];
    for (const n of ['One', 'Two', 'Three', 'Four']) {
      videos.push(await addMusicVideo(kysely, `Artist - ${n}.mp4`));
    }
    // The ads live in a filler list, and are NOT already part of the channel.
    const ads = [
      await addMusicVideo(kysely, 'Ad - X.mp4', { folder: '/Volumes/Plex/Ads/' }),
      await addMusicVideo(kysely, 'Ad - Y.mp4', { folder: '/Volumes/Plex/Ads/' }),
    ];
    const channelId = (
      await channelDb.saveChannel(
        createSaveableChannel(defaultTranscodeConfigId, {
          name: 'Ads',
          number: 1800,
          adBreakConfig: { enabled: true, fillerListId: v4(), everyNItems: 2, ...config } as never,
        }),
      )
    ).channel.uuid;
    const items = videos.map((id) => ({ type: 'content' as const, id, durationMs: 200_000 }));
    await channelDb.saveLineup(channelId, { items });
    await channelDb.setChannelPrograms(channelId, items);
    const service = new AdBreakApplicationService(
      channelDb as ChannelDB,
      { getFillerPrograms: async () => ads.map((uuid) => ({ uuid, duration: 30_000 })) } as never,
    );
    return { service, channelId, videos, ads };
  };

  const contentIds = async (channelDb: IChannelDB, channelId: string) =>
    [
      ...new Set(
        (await channelDb.loadLineup(channelId)).items.flatMap((i) =>
          i.type === 'content' ? [i.id] : [],
        ),
      ),
    ].sort();

  test('a mirror gets its own ad breaks back each time it is rebuilt', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { channelId } = await setupAds(channelDb, kysely, defaultTranscodeConfigId, {
      target: { mode: 'count', adCount: 1 },
    });
    // A mirror of that channel, with the same ad break settings.
    const mirrorId = (await channelDb.copyChannel(channelId, false, true)).channel.uuid;
    const breaksIn = async () =>
      (await channelDb.loadLineup(mirrorId)).items.filter(
        (i) => i.type === 'content' && i.fillerType === 'break',
      ).length;
    // Copying leaves a mirror with only the source's content: no breaks yet.
    expect(await breaksIn()).toBe(0);

    // Rebuilding it from its source (as happens whenever the source gains
    // something) drops anything it had, and the step that adds the mirror's
    // own breaks must run again.
    expect(await channelDb.reshuffleMirror(mirrorId)).toBe(true);

    expect(await breaksIn()).toBeGreaterThan(0);
  });

  test("links the ads it inserts to the channel, so the guide and player can resolve them", async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, channelId, videos } = await setupAds(channelDb, kysely, defaultTranscodeConfigId, {
      target: { mode: 'count', adCount: 1 },
    });

    const result = await service.applyToChannel(channelId);

    expect(result.breaksInserted).toBe(2);
    const inLineup = await contentIds(channelDb, channelId);
    expect(inLineup.length).toBeGreaterThan(videos.length); // some ads went in
    // Every program in the lineup, ads included, is linked to the channel.
    expect(await linkedPrograms(kysely, channelId)).toEqual(inLineup);
  });

  test('re-applying keeps the links in step: an ad that is no longer used is unlinked', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, channelId } = await setupAds(channelDb, kysely, defaultTranscodeConfigId, {
      target: { mode: 'count', adCount: 1 },
    });

    for (let i = 0; i < 4; i++) {
      await service.applyToChannel(channelId);
      expect(await linkedPrograms(kysely, channelId)).toEqual(await contentIds(channelDb, channelId));
    }
  });

  test('leaves the links alone when it skips the channel', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { service, channelId, videos } = await setupAds(channelDb, kysely, defaultTranscodeConfigId, {
      enabled: false,
      target: { mode: 'count', adCount: 1 },
    });

    const result = await service.applyToChannel(channelId);

    expect(result.skipped).toBeDefined();
    expect(await linkedPrograms(kysely, channelId)).toEqual([...videos].sort());
  });
});


describe('MusicLibraryRefreshService (keeping channels current as the video list changes)', () => {

  // The test videos are not real files, so there is nothing to read tags from.
  const noTags = (drizzle: ReturnType<typeof DBAccess.instance.drizzle> extends infer D ? NonNullable<D> : never) => {
    const tags = new MusicVideoTagService(drizzle, {
      ffmpegSettings: () => ({ ffprobeExecutablePath: 'ffprobe' }),
    } as never);
    tags.stat = () => null;
    return tags;
  };
  const setup = async (channelDb: IChannelDB, kysely: Kysely<DB>, defaultTranscodeConfigId: string) => {
    const drizzle = DBAccess.instance.drizzle!;
    const rules = new MusicChannelRuleService(drizzle, channelDb as ChannelDB);
    const enrichment = new MusicVideoEnrichmentService(drizzle, rules);
    const catalogue = new FakeCatalogue({ ...FIXED });
    const recordings = new FakeRecordings({ ...RECORDINGS });
    enrichment.client = catalogue;
    enrichment.recordings = recordings;
    const refresh = new MusicLibraryRefreshService(drizzle, enrichment, rules, noTags(drizzle));

    const loser = await addMusicVideo(kysely, 'Beck - Loser.mp4');
    const make = async (number: number, rule: import('@tunarr/types/schemas').MusicChannelRule) =>
      (await channelDb.saveChannel(createSaveableChannel(defaultTranscodeConfigId, { name: `R${number}`, number, musicRule: rule }))).channel.uuid;
    const mix = await make(1900, { pathIncludes: ['/Normal/'] });
    const nineties = await make(1901, { decades: [1990], pathIncludes: ['/Normal/'] });
    // The first pass, as the person would have run it.
    enrichment.start({ pathIncludes: ['/Normal/'] });
    await enrichment.whenIdle();
    const idsOf = async (id: string) => (await channelDb.loadLineup(id)).items.map((i) => (i.type === 'content' ? i.id : ''));
    return { rules, enrichment, catalogue, recordings, refresh, loser, mix, nineties, make, idsOf };
  };

  test('a newly added video is looked up and joins the right channels, with nothing pressed', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { refresh, enrichment, mix, nineties, idsOf } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const teen = await addMusicVideo(kysely, 'Nirvana - Smells Like Teen Spirit.mp4'); // added to the library

    const result = await refresh.refresh();
    await enrichment.whenIdle();

    expect(result).toMatchObject({ lookupStarted: true, lookupTotal: 1 });
    expect(await idsOf(mix)).toContain(teen);
    expect(await idsOf(nineties)).toContain(teen); // 1991, confirmed
  });

  /**
   * A refresh that reads tags from "files" whose tags are given by name. Reads
   * are recorded, and `touch` makes every file look modified.
   */
  const tagged = (
    enrichment: MusicVideoEnrichmentService,
    rules: MusicChannelRuleService,
    tagsByFile: Record<string, Record<string, string>>,
  ) => {
    const drizzle = DBAccess.instance.drizzle!;
    const tags = new MusicVideoTagService(drizzle, {
      ffmpegSettings: () => ({ ffprobeExecutablePath: 'ffprobe' }),
    } as never);
    const reads: string[] = [];
    let modified = 1;
    tags.stat = () => ({ size: 100, mtimeMs: modified });
    tags.probe = async (_ffprobe, file) => {
      reads.push(file);
      const name = Object.keys(tagsByFile).find((n) => file.endsWith(n));
      if (!name) throw new Error('Invalid data found when processing input');
      return JSON.stringify({ format: { tags: tagsByFile[name] } });
    };
    return {
      refresh: new MusicLibraryRefreshService(drizzle, enrichment, rules, tags),
      reads,
      touch: () => {
        modified++;
      },
    };
  };

  test("a tagged video is placed by its own tags, and the catalogue is never asked about it", async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules, enrichment, catalogue, make, nineties, mix, idsOf } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const file = 'Radiohead - Karma Police - 1997.mp4';
    const video = await addMusicVideo(kysely, file);
    const indie = await make(1902, { genres: ['indie_alt'], pathIncludes: ['/Normal/'] });
    const rock = await make(1903, { genres: ['rock'], pathIncludes: ['/Normal/'] });
    const pop = await make(1904, { genres: ['pop'], pathIncludes: ['/Normal/'] });
    const { refresh } = tagged(enrichment, rules, {
      [file]: { title: 'Karma Police', artist: 'Radiohead', genre: 'Alternative; Rock', date: '1997' },
    });

    await refresh.refresh();
    await enrichment.whenIdle();

    expect(await idsOf(nineties)).toContain(video); // the tag's year
    expect(await idsOf(indie)).toContain(video); // "Alternative"
    expect(await idsOf(rock)).toContain(video); // "Rock": both labels count
    expect(await idsOf(pop)).not.toContain(video);
    expect(await idsOf(mix)).toContain(video);
    expect(catalogue.calls).not.toContain('Radiohead - Karma Police');
  });

  test('a video whose tags have no year is looked up for the year only; its tagged genres are kept', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules, enrichment, catalogue, make, nineties, idsOf } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const file = 'Nirvana - Smells Like Teen Spirit.mp4'; // no year in the tags or the name
    const video = await addMusicVideo(kysely, file);
    const country = await make(1905, { genres: ['country'], pathIncludes: ['/Normal/'] });
    const rock = await make(1906, { genres: ['rock'], pathIncludes: ['/Normal/'] });
    const { refresh } = tagged(enrichment, rules, {
      [file]: { title: 'Smells Like Teen Spirit', artist: 'Nirvana', genre: 'Country' },
    });

    await refresh.refresh();
    await enrichment.whenIdle();

    expect(catalogue.calls).toContain('Nirvana - Smells Like Teen Spirit');
    expect(await idsOf(nineties)).toContain(video); // 1991, from the lookup
    expect(await idsOf(country)).toContain(video); // the tags' genre, not the catalogue's
    expect(await idsOf(rock)).not.toContain(video);
  });

  test('a file is read once, and again only after it changes', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules, enrichment } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const file = 'Blur - Country House - 1995.mp4';
    await addMusicVideo(kysely, file);
    const { refresh, reads, touch } = tagged(enrichment, rules, {
      [file]: { title: 'Country House', artist: 'Blur', genre: 'Rock', date: '1995' },
    });

    await refresh.refresh();
    await refresh.refresh();
    const readsOfIt = () => reads.filter((r) => r.endsWith(file)).length;
    expect(readsOfIt()).toBe(1);

    touch(); // retagged
    await refresh.refresh();
    expect(readsOfIt()).toBe(2);
  });

  test('a file that cannot be read is tried again next time and does not stop the others', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { rules, enrichment, nineties, idsOf } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const good = 'Blur - Country House - 1995.mp4';
    const bad = 'Broken - File - 1995.mp4';
    const goodId = await addMusicVideo(kysely, good);
    await addMusicVideo(kysely, bad);
    const { refresh, reads } = tagged(enrichment, rules, {
      [good]: { title: 'Country House', artist: 'Blur', genre: 'Rock', date: '1995' },
    });

    await refresh.refresh();
    await enrichment.whenIdle();
    await refresh.refresh();

    expect(await idsOf(nineties)).toContain(goodId);
    expect(reads.filter((r) => r.endsWith(bad)).length).toBe(2); // unreadable: asked again
    expect(reads.filter((r) => r.endsWith(good)).length).toBe(1); // read: not again
  });

  test('a video removed from the library leaves the channels', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { refresh, enrichment, mix, nineties, loser, idsOf } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    // Another video stays: a rule that matches nothing at all leaves its
    // channel alone rather than emptying it, which is a separate behaviour.
    const teen = await addMusicVideo(kysely, 'Nirvana - Smells Like Teen Spirit.mp4');
    await refresh.refresh();
    await enrichment.whenIdle();
    expect(await idsOf(mix)).toEqual(expect.arrayContaining([loser, teen]));

    await kysely.updateTable('program').set({ state: 'missing' }).where('uuid', '=', loser).execute();
    const result = await refresh.refresh();

    expect(result.channelsRebuilt).toBeGreaterThan(0);
    expect(await idsOf(mix)).not.toContain(loser);
    expect(await idsOf(nineties)).not.toContain(loser);
    expect(await idsOf(mix)).toContain(teen);
  });

  test('re-adding a removed video finds its earlier lookup, so it is not looked up again', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { refresh, catalogue, mix, loser, idsOf } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    await kysely.updateTable('program').set({ state: 'missing' }).where('uuid', '=', loser).execute();
    await refresh.refresh();
    catalogue.calls.length = 0;

    // The same file comes back (under a new program, as after a re-match).
    const again = await addMusicVideo(kysely, 'Beck - Loser.mp4');
    const result = await refresh.refresh();

    expect(result.lookupStarted).toBe(false);
    expect(catalogue.calls).toEqual([]);
    expect(await idsOf(mix)).toContain(again);
  });

  test('with nothing outstanding it starts no lookup and leaves the last run\'s report alone', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { refresh, enrichment } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    const before = enrichment.progress;

    const result = await refresh.refresh();

    expect(result).toMatchObject({ lookupStarted: false, lookupTotal: 0 });
    expect(enrichment.progress).toEqual(before);
  });

  test('only looks in the folders the rule channels draw from', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { refresh, enrichment, catalogue } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    await addMusicVideo(kysely, 'MTV - Recording.mp4', { folder: CHANNELS });
    await addMusicVideo(kysely, 'Nirvana - Smells Like Teen Spirit.mp4');
    catalogue.calls.length = 0;

    await refresh.refresh();
    await enrichment.whenIdle();

    expect(catalogue.calls).toEqual(['Nirvana - Smells Like Teen Spirit']);
  });

  test('looks nothing up when no rule channel names a folder', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const drizzle = DBAccess.instance.drizzle!;
    const rules = new MusicChannelRuleService(drizzle, channelDb as ChannelDB);
    const enrichment = new MusicVideoEnrichmentService(drizzle, rules);
    const catalogue = new FakeCatalogue({ ...FIXED });
    enrichment.client = catalogue;
    enrichment.recordings = new FakeRecordings({ ...RECORDINGS });
    await addMusicVideo(kysely, 'Beck - Loser.mp4');
    // A rule with a decade but no folder would mean "every video", recordings included.
    await channelDb.saveChannel(createSaveableChannel(defaultTranscodeConfigId, { name: 'D', number: 1910, musicRule: { decades: [1990] } }));

    const result = await new MusicLibraryRefreshService(drizzle, enrichment, rules, noTags(drizzle)).refresh();

    expect(result.lookupStarted).toBe(false);
    expect(catalogue.calls).toEqual([]);
  });

  test('does not start a second lookup while one is running', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { refresh, enrichment } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    await addMusicVideo(kysely, 'Nirvana - Smells Like Teen Spirit.mp4');
    enrichment.start({ pathIncludes: ['/Normal/'] }); // already running

    const result = await refresh.refresh();

    expect(result.lookupStarted).toBe(false);
    await enrichment.whenIdle();
  });

  test('backs off for an hour after a lookup had to postpone checks, then tries again', async ({
    db: _db, kysely, channelDb, defaultTranscodeConfigId,
  }) => {
    const { refresh, enrichment, recordings } = await setup(channelDb, kysely, defaultTranscodeConfigId);
    // MusicBrainz is down for the next video.
    recordings.responses['Nirvana - Smells Like Teen Spirit'] = new CatalogueUnavailableError('busy');
    await addMusicVideo(kysely, 'Nirvana - Smells Like Teen Spirit.mp4');
    await refresh.refresh();
    await enrichment.whenIdle();
    expect(enrichment.progress.deferred).toBe(1);

    // Half an hour later: leave it alone.
    const finished = enrichment.progress.finishedAt!;
    refresh.now = () => finished + 30 * 60_000;
    expect((await refresh.refresh()).lookupStarted).toBe(false);

    // An hour and a bit later, with the service back: try again.
    recordings.responses['Nirvana - Smells Like Teen Spirit'] = RECORDINGS['Nirvana - Smells Like Teen Spirit'];
    refresh.now = () => finished + 61 * 60_000;
    const retry = await refresh.refresh();
    await enrichment.whenIdle();

    expect(retry.lookupStarted).toBe(true);
    expect(enrichment.progress.crossChecked).toBe(1);
  });
});
