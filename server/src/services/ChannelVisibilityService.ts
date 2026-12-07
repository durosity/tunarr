import { inject, injectable } from 'inversify';
import type { IChannelDB } from '../db/interfaces/IChannelDB.ts';
import { KEYS } from '../types/inject.ts';
import { LoggerFactory } from '../util/logging/LoggerFactory.ts';
import { isChannelHidden } from './channelVisibility.ts';
import { M3uService } from './M3UService.ts';

export interface VisibilityRefresh {
  /** Whether the playlist was rebuilt. */
  rebuilt: boolean;
  /** Channels that became hidden since the last check. */
  nowHidden: string[];
  /** Channels that became visible since the last check. */
  nowVisible: string[];
}

/**
 * Notices when a channel crosses the edge of its date range (a Christmas
 * channel on 27 December or 1 December) and rebuilds the playlist.
 *
 * The HomeKit/Plex lineup is worked out on each request, so it follows the
 * calendar by itself. The M3U playlist is cached in a file, though, and
 * would keep showing yesterday's channels until something rebuilt it.
 */
@injectable()
export class ChannelVisibilityService {
  readonly #logger = LoggerFactory.child({
    className: ChannelVisibilityService.name,
  });

  /** Which channels were hidden at the last check. Unknown until the first. */
  #hidden?: Set<string>;

  constructor(
    @inject(KEYS.ChannelDB) private channelDB: IChannelDB,
    @inject(M3uService) private m3uService: M3uService,
  ) {}

  async refresh(now: Date = new Date()): Promise<VisibilityRefresh> {
    const channels = await this.channelDB.getAllChannels();
    const hidden = new Set(
      channels.filter((c) => isChannelHidden(c, now)).map((c) => c.uuid),
    );

    const previous = this.#hidden;
    this.#hidden = hidden;

    const nowHidden = [...hidden].filter((id) => !previous?.has(id));
    const nowVisible = previous
      ? [...previous].filter((id) => !hidden.has(id))
      : [];

    // The first check always rebuilds: the cached playlist may date from
    // before a restart, across a date boundary.
    if (previous && nowHidden.length === 0 && nowVisible.length === 0) {
      return { rebuilt: false, nowHidden: [], nowVisible: [] };
    }

    if (previous) {
      const name = (id: string) =>
        channels.find((c) => c.uuid === id)?.name ?? id;
      this.#logger.info(
        'Channels changed visibility by date range. Now hidden: [%s]. Now visible: [%s]. Rebuilding the playlist.',
        nowHidden.map(name).join(', '),
        nowVisible.map(name).join(', '),
      );
    }
    await this.m3uService.regenerateCache();
    return { rebuilt: true, nowHidden, nowVisible };
  }
}
