import fs from 'node:fs';
import path from 'node:path';
import { emptyState, type SyncState, type SyncStore } from './plexChannelSync.ts';

/** Keeps the sync's memory, and backups of Plex's channel list, in the data folder. */
export class FileSyncStore implements SyncStore {
  readonly #file: string;
  readonly #backups: string;

  constructor(dataDir: string) {
    this.#file = path.join(dataDir, 'plex-channel-sync.json');
    this.#backups = path.join(dataDir, 'plex-channel-sync-backups');
  }

  #all(): Record<string, SyncState> {
    try {
      return JSON.parse(fs.readFileSync(this.#file, 'utf8')) as Record<string, SyncState>;
    } catch {
      return {};
    }
  }

  load(sourceId: string): SyncState {
    return { ...emptyState(), ...this.#all()[sourceId] };
  }

  save(sourceId: string, state: SyncState): void {
    const all = this.#all();
    all[sourceId] = state;
    // Written whole and then moved into place, so a crash cannot leave half a file.
    const tmp = `${this.#file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all, null, 2));
    fs.renameSync(tmp, this.#file);
  }

  backup(sourceId: string, enabled: readonly number[]): string {
    fs.mkdirSync(this.#backups, { recursive: true });
    const file = path.join(
      this.#backups,
      `${sourceId}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
    );
    fs.writeFileSync(file, JSON.stringify({ sourceId, enabled }, null, 2));
    return file;
  }
}
