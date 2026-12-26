import { isNotNull } from 'drizzle-orm';
import { inject, injectable } from 'inversify';
import { Channel } from '../../db/schema/Channel.ts';
import type { DrizzleDBAccess } from '../../db/schema/index.ts';
import { KEYS } from '../../types/inject.ts';
import { LoggerFactory } from '../../util/logging/LoggerFactory.ts';
import { MusicChannelRuleService } from './MusicChannelRuleService.ts';
import { MusicVideoEnrichmentService } from './MusicVideoEnrichmentService.ts';
import { MusicVideoTagService } from './MusicVideoTagService.ts';

export interface LibraryRefresh {
  /** Whether a lookup was started for new videos. */
  lookupStarted: boolean;
  /** How many videos it set out to look up. */
  lookupTotal: number;
  /** How many rule-based channels were rebuilt (changed). */
  channelsRebuilt: number;
}

/**
 * Keeps the music channels current as the video list changes. Run on a
 * schedule, so adding or removing videos needs no button pressed:
 *
 *  - Videos not yet looked up (new ones, or ones whose year check is still
 *    outstanding) are looked up in the background.
 *  - Rule-based channels are rebuilt, so a removed video leaves them and a new
 *    one that has been looked up joins them. A channel whose matching videos
 *    haven't changed keeps its order.
 *
 * Only the folders the rule channels draw from are looked up, so recorded
 * broadcasts and the like are left alone.
 */
@injectable()
export class MusicLibraryRefreshService {
  readonly #logger = LoggerFactory.child({
    className: MusicLibraryRefreshService.name,
  });

  /** Replaceable so tests can move the clock. */
  now: () => number = Date.now;

  /**
   * After a lookup that had to postpone checks or stopped on an error (the
   * second source being down), leave it this long before trying again,
   * instead of restarting a run that will fail the same way every half hour.
   */
  retryAfterTroubleMs = 60 * 60_000;

  constructor(
    @inject(KEYS.DrizzleDB) private db: DrizzleDBAccess,
    @inject(MusicVideoEnrichmentService)
    private enrichment: MusicVideoEnrichmentService,
    @inject(MusicChannelRuleService) private rules: MusicChannelRuleService,
    @inject(MusicVideoTagService) private tags: MusicVideoTagService,
  ) {}

  /** The folders any rule channel takes its videos from. */
  #ruleFolders(): string[] {
    const rows = this.db
      .select({ rule: Channel.musicRule })
      .from(Channel)
      .where(isNotNull(Channel.musicRule))
      .all();
    return [...new Set(rows.flatMap((r) => r.rule?.pathIncludes ?? []))];
  }

  async refresh(): Promise<LibraryRefresh> {
    const folders = this.#ruleFolders();

    // First, what the files themselves say: it decides which videos still
    // need looking up at all, and is all the genre channels need.
    if (folders.length > 0) {
      try {
        await this.tags.sync({ pathIncludes: folders });
      } catch (err) {
        this.#logger.error(err, 'Could not read music video tags');
      }
    }

    let lookupStarted = false;
    let lookupTotal = 0;
    // With no folder to look in there's nothing to look up (a rule with no
    // folder would otherwise mean every video, recordings included).
    const last = this.enrichment.progress;
    const recentTrouble =
      last.finishedAt !== undefined &&
      this.now() - last.finishedAt < this.retryAfterTroubleMs &&
      (last.deferred > 0 || !!last.error);
    if (folders.length > 0 && !last.running && !recentTrouble) {
      const options = { pathIncludes: folders };
      // Checked first, so a routine run with nothing to do leaves the last
      // run's report (its errors, what it postponed) as it was.
      lookupTotal = this.enrichment.outstandingCount(options);
      if (lookupTotal > 0) {
        lookupStarted = this.enrichment.start(options).started;
        this.#logger.info(
          'Looking up %d new or unchecked music videos in the background.',
          lookupTotal,
        );
      }
    }

    // Independent of the lookup: it also picks up videos that left the
    // library, and ones looked up since the last time.
    const results = await this.rules.rebuildAll();
    const channelsRebuilt = results.filter((r) => r.changed).length;
    if (channelsRebuilt > 0) {
      this.#logger.info(
        'Rebuilt %d music channel(s) after the video list changed.',
        channelsRebuilt,
      );
    }

    return { lookupStarted, lookupTotal: lookupStarted ? lookupTotal : 0, channelsRebuilt };
  }
}
