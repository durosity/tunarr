import type { PlexDvr } from '@tunarr/types/plex';
import { planChannelMap, type ChannelMapPlan } from './plexChannelMap.ts';

/** The calls to Plex this needs. `PlexApiClient` provides them. */
export interface PlexDvrClient {
  getDvrs(): Promise<PlexDvr[]>;
  getDeviceChannels(deviceKey: string): Promise<unknown>;
  getEpgLineupChannels(lineup: string): Promise<unknown>;
  setDeviceChannelMap(
    deviceKey: string,
    numbers: readonly number[],
  ): Promise<void>;
}

export interface SyncState {
  /** Whether the guide update adds new channels to Plex by itself. */
  enabled: boolean;
  /** Channels already added, or deliberately left out. Never added again. */
  offered: number[];
}

export interface SyncStore {
  load(sourceId: string): SyncState;
  save(sourceId: string, state: SyncState): void;
  /** Keeps a copy of what was ticked before a change. Returns where. */
  backup(sourceId: string, enabled: readonly number[]): string;
}

export const emptyState = (): SyncState => ({ enabled: false, offered: [] });

type Rec = Record<string, unknown>;
const asRec = (v: unknown): Rec =>
  typeof v === 'object' && v !== null ? (v as Rec) : {};
const listOf = (raw: unknown, field: string): Rec[] => {
  const l = asRec(asRec(raw)['MediaContainer'])[field];
  return Array.isArray(l) ? l.map(asRec) : [];
};

/** The DVR and tuner device that point at this Tunarr (by its port). */
export function findTunarrDevice(dvrs: readonly PlexDvr[], tunarrPort: number) {
  for (const dvr of dvrs) {
    for (const device of dvr.Device ?? []) {
      try {
        if (new URL(device.uri).port === String(tunarrPort)) {
          return { dvr, device };
        }
      } catch {
        // not a URL: not ours
      }
    }
  }
  return undefined;
}

/** The channel numbers ticked in a device's Channel Matching. */
export function enabledNumbers(
  device: { ChannelMapping?: { deviceIdentifier: string; enabled: string }[] },
): number[] {
  return (device.ChannelMapping ?? [])
    .filter((m) => m.enabled === '1')
    .map((m) => Number(m.deviceIdentifier))
    .filter((n) => Number.isInteger(n))
    .sort((a, b) => a - b);
}

export interface Inspection {
  found: boolean;
  reason?: string;
  dvrKey?: string;
  deviceKey?: string;
  enabled: number[];
  plexTuner: number[];
  plan?: ChannelMapPlan;
}

export interface SyncArgs {
  plex: PlexDvrClient;
  /** Channels Tunarr offers Plex as tuner channels. */
  tunerNumbers: readonly number[];
  tunarrPort: number;
  state: SyncState;
  exclude?: readonly number[];
}

/** Reads Plex and works out what would be added. Changes nothing. */
export async function inspectPlexChannels(a: SyncArgs): Promise<Inspection> {
  const none = { enabled: [], plexTuner: [] };
  const dvrs = await a.plex.getDvrs();
  const hit = findTunarrDevice(dvrs, a.tunarrPort);
  if (!hit) {
    return {
      found: false,
      reason: `No Plex DVR uses a tuner at port ${a.tunarrPort}`,
      ...none,
    };
  }
  const { dvr, device } = hit;
  const plexTuner = listOf(await a.plex.getDeviceChannels(device.key), 'DeviceChannel')
    .map((c) => Number(c['key']))
    .filter((n) => Number.isInteger(n));
  // Plex nests them: MediaContainer.Lineup[].Channel[], the guide id in `key`.
  const guideIds = listOf(
    await a.plex.getEpgLineupChannels(dvr.lineup),
    'Lineup',
  ).flatMap((lineup) =>
    (Array.isArray(lineup['Channel']) ? lineup['Channel'] : []).map((c) =>
      String(asRec(c)['key']),
    ),
  );
  const enabled = enabledNumbers(device);
  const plan = planChannelMap({
    tunerNumbers: a.tunerNumbers,
    enabled,
    offered: a.state.offered,
    exclude: a.exclude,
    plexTuner,
    plexGuideIds: guideIds,
  });
  return {
    found: true,
    dvrKey: dvr.key,
    deviceKey: device.key,
    enabled,
    plexTuner,
    plan,
  };
}

export interface SyncResult extends Inspection {
  applied: boolean;
  backup?: string;
  /** After saving, Plex was asked again and everything sent is ticked. */
  verified?: boolean;
  missingAfter?: number[];
}

/**
 * Adds the channels `inspectPlexChannels` finds, never removing or unticking
 * anything. The complete set is sent (Plex's save replaces the whole list),
 * a copy of what was ticked is kept first, and Plex is asked again afterwards.
 */
export async function syncPlexChannels(
  a: SyncArgs & { store: SyncStore; sourceId: string; dryRun?: boolean },
): Promise<SyncResult> {
  const ins = await inspectPlexChannels(a);
  if (!ins.found || !ins.plan || !ins.deviceKey) {
    return { ...ins, applied: false };
  }
  const { plan } = ins;
  const remember = (extra: readonly number[]) => {
    const offered = [...new Set([...a.state.offered, ...extra])].sort((x, y) => x - y);
    a.state.offered = offered;
    a.store.save(a.sourceId, a.state);
  };

  if (a.dryRun) {
    return { ...ins, applied: false };
  }
  if (plan.added.length === 0) {
    if (a.exclude?.length) remember(a.exclude);
    return { ...ins, applied: false };
  }

  const backup = a.store.backup(a.sourceId, ins.enabled);
  await a.plex.setDeviceChannelMap(ins.deviceKey, plan.send);

  const after = findTunarrDevice(await a.plex.getDvrs(), a.tunarrPort);
  const nowEnabled = new Set(after ? enabledNumbers(after.device) : []);
  const missingAfter = plan.send.filter((n) => !nowEnabled.has(n));
  const verified = missingAfter.length === 0;
  if (verified) {
    remember([...plan.added, ...(a.exclude ?? [])]);
  }
  return { ...ins, applied: true, backup, verified, missingAfter };
}
