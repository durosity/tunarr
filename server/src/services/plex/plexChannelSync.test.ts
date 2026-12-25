import type { PlexDvr } from '@tunarr/types/plex';
import { describe, expect, test } from 'vitest';
import { getChannelId } from '../../util/channels.ts';
import {
  emptyState,
  syncPlexChannels,
  type PlexDvrClient,
  type SyncState,
  type SyncStore,
} from './plexChannelSync.ts';

function fakePlex(o: {
  enabled: number[];
  tuner: number[];
  guide: number[];
  ignoreSaves?: boolean;
  uri?: string;
}) {
  let enabled = [...o.enabled];
  const saves: number[][] = [];
  const plex: PlexDvrClient = {
    getDvrs: async () =>
      [
        {
          key: '14',
          lineup: 'lineup://guide',
          Device: [
            {
              key: '1',
              uri: o.uri ?? 'http://10.0.1.10:8000',
              ChannelMapping: enabled.map((n) => ({
                channelKey: getChannelId(n),
                deviceIdentifier: String(n),
                enabled: '1',
                lineupIdentifier: String(n),
              })),
            },
          ],
        },
      ] as unknown as PlexDvr[],
    getDeviceChannels: async () => ({
      MediaContainer: { DeviceChannel: o.tuner.map((n) => ({ key: String(n) })) },
    }),
    // The shape Plex really returns for /livetv/epg/lineupchannels.
    getEpgLineupChannels: async () => ({
      MediaContainer: {
        size: 1,
        Lineup: [
          {
            uuid: 'lineup://guide',
            Channel: o.guide.map((n) => ({
              identifier: String(n),
              key: getChannelId(n),
              channelVcn: String(n),
            })),
          },
        ],
      },
    }),
    setDeviceChannelMap: async (_key, numbers) => {
      saves.push([...numbers]);
      if (!o.ignoreSaves) enabled = [...numbers];
    },
  };
  return { plex, saves };
}

function fakeStore(initial: SyncState = emptyState()) {
  let state = { ...initial };
  const backups: number[][] = [];
  const store: SyncStore = {
    load: () => ({ ...state, offered: [...state.offered] }),
    save: (_id, s) => {
      state = { ...s, offered: [...s.offered] };
    },
    backup: (_id, enabled) => {
      backups.push([...enabled]);
      return '/backups/x.json';
    },
  };
  return { store, backups, current: () => state };
}

const all5 = [1, 2, 3, 4, 5];
const run = (
  f: ReturnType<typeof fakePlex>,
  s: ReturnType<typeof fakeStore>,
  extra: { dryRun?: boolean; exclude?: number[] } = {},
) =>
  syncPlexChannels({
    plex: f.plex,
    tunerNumbers: all5,
    tunarrPort: 8000,
    state: s.store.load('s'),
    store: s.store,
    sourceId: 's',
    ...extra,
  });

describe('syncPlexChannels', () => {
  test('adds the new channels, sends the whole set, backs up first, and checks', async () => {
    const f = fakePlex({ enabled: [1, 2], tuner: all5, guide: all5 });
    const s = fakeStore();

    const r = await run(f, s);

    expect(f.saves).toEqual([[1, 2, 3, 4, 5]]); // existing 1, 2 are in the save
    expect(s.backups).toEqual([[1, 2]]); // what was ticked before
    expect(r).toMatchObject({ applied: true, verified: true });
    expect(s.current().offered).toEqual([3, 4, 5]);
  });

  test('a dry run changes nothing, in Plex or in its memory', async () => {
    const f = fakePlex({ enabled: [1], tuner: all5, guide: all5 });
    const s = fakeStore();

    const r = await run(f, s, { dryRun: true });

    expect(f.saves).toEqual([]);
    expect(s.backups).toEqual([]);
    expect(s.current().offered).toEqual([]);
    expect(r.plan?.added).toEqual([2, 3, 4, 5]);
  });

  test('leaves alone, and remembers, the channels it is told to exclude', async () => {
    const f = fakePlex({ enabled: [1], tuner: all5, guide: all5 });
    const s = fakeStore();

    await run(f, s, { exclude: [2] });

    expect(f.saves).toEqual([[1, 3, 4, 5]]);
    expect(s.current().offered).toEqual([2, 3, 4, 5]);
  });

  test('does not tick again a channel that was added and then unticked in Plex', async () => {
    // 3 was added earlier; the user unticked it. Nothing else is new.
    const f = fakePlex({ enabled: [1, 2, 4, 5], tuner: all5, guide: all5 });
    const s = fakeStore({ enabled: true, offered: [3] });

    const r = await run(f, s);

    expect(f.saves).toEqual([]);
    expect(r.applied).toBe(false);
  });

  test('waits until Plex has scanned the channel and holds its guide entry', async () => {
    const f = fakePlex({ enabled: [1], tuner: [1, 2, 3], guide: [1, 2] });
    const s = fakeStore();

    const r = await run(f, s);

    expect(f.saves).toEqual([[1, 2]]);
    expect(r.plan?.leftAlone).toContainEqual({ number: 3, reason: 'no-guide-yet' });
    expect(r.plan?.leftAlone).toContainEqual({ number: 4, reason: 'not-scanned-by-plex' });
    expect(s.current().offered).toEqual([2]); // 3 and 4 are tried again later
  });

  test('does nothing when no Plex DVR uses this Tunarr', async () => {
    const f = fakePlex({ enabled: [1], tuner: all5, guide: all5, uri: 'http://10.0.1.10:9999' });
    const s = fakeStore();

    const r = await run(f, s);

    expect(r.found).toBe(false);
    expect(f.saves).toEqual([]);
  });

  test('does not record a channel as added when Plex did not take the save', async () => {
    const f = fakePlex({ enabled: [1], tuner: all5, guide: all5, ignoreSaves: true });
    const s = fakeStore();

    const r = await run(f, s);

    expect(r).toMatchObject({ applied: true, verified: false });
    expect(r.missingAfter).toEqual([2, 3, 4, 5]);
    expect(s.current().offered).toEqual([]); // so it is tried again
  });
});
