import fs from 'node:fs';
import { inject, injectable } from 'inversify';
import type { ISettingsDB } from '../../db/interfaces/ISettingsDB.ts';
import type { DrizzleDBAccess } from '../../db/schema/index.ts';
import { KEYS } from '../../types/inject.ts';
import { LoggerFactory } from '../../util/logging/LoggerFactory.ts';
import {
  loadMetadata,
  loadMusicVideoFiles,
  recordTags,
  type PathFilter,
} from './musicVideoLibrary.ts';
import { readFileTags, runFfprobe, type ProbeRunner } from './musicVideoTags.ts';

export interface TagSyncResult {
  /** Videos in scope. */
  files: number;
  /** Read this time (new, or changed since last read). */
  read: number;
  /** Already read and unchanged. */
  unchanged: number;
  /** ffprobe could not read them; tried again next time. */
  failed: number;
  /** Not reachable from here (the file is not where the media server says). */
  unreachable: number;
}

/**
 * Keeps what the music video files' own tags say up to date. Each file is read
 * once, and again only when it changes (its size or modified time), so the
 * routine check costs a stat per file and only new or retagged videos are
 * actually opened.
 */
@injectable()
export class MusicVideoTagService {
  readonly #logger = LoggerFactory.child({
    className: MusicVideoTagService.name,
  });

  /** Replaceable so tests need no files. */
  stat: (path: string) => { size: number; mtimeMs: number } | null = (path) => {
    try {
      const s = fs.statSync(path);
      return { size: s.size, mtimeMs: s.mtimeMs };
    } catch {
      return null;
    }
  };
  probe: ProbeRunner = runFfprobe;
  /** How many files are read at once. */
  concurrency = 6;

  constructor(
    @inject(KEYS.DrizzleDB) private db: DrizzleDBAccess,
    @inject(KEYS.SettingsDB) private settings: ISettingsDB,
  ) {}

  async sync(filter: PathFilter = {}): Promise<TagSyncResult> {
    const files = [...loadMusicVideoFiles(this.db, filter).values()];
    const known = loadMetadata(this.db);
    const ffprobe = this.settings.ffmpegSettings().ffprobeExecutablePath;

    const result: TagSyncResult = {
      files: files.length,
      read: 0,
      unchanged: 0,
      failed: 0,
      unreachable: 0,
    };

    const todo: { fileKey: string; path: string; signature: string }[] = [];
    for (const file of files) {
      const st = this.stat(file.path);
      if (!st) {
        result.unreachable++;
        continue;
      }
      const signature = `${st.size}:${Math.floor(st.mtimeMs)}`;
      if (known.get(file.fileKey)?.tagsSignature === signature) {
        result.unchanged++;
      } else {
        todo.push({ fileKey: file.fileKey, path: file.path, signature });
      }
    }

    let next = 0;
    const worker = async () => {
      for (;;) {
        const item = todo[next++];
        if (!item) return;
        try {
          const tags = await readFileTags(item.path, ffprobe, this.probe);
          recordTags(this.db, { ...item, tags });
          result.read++;
        } catch (err) {
          result.failed++;
          this.#logger.debug(err, 'Could not read tags from %s', item.path);
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(this.concurrency, todo.length) }, worker),
    );

    if (result.read > 0 || result.failed > 0 || result.unreachable > 0) {
      this.#logger.info(
        'Music video tags: %d read, %d unchanged, %d unreadable, %d not reachable.',
        result.read,
        result.unchanged,
        result.failed,
        result.unreachable,
      );
    }
    return result;
  }
}
