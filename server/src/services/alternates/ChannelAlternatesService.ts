import { monthDayOf } from '@tunarr/shared/util';
import type { VisibilityWindow } from '@tunarr/types/schemas';
import { and, asc, eq, isNotNull, max, min } from 'drizzle-orm';
import { inject, injectable } from 'inversify';
import dayjs from 'dayjs';
import { Channel } from '../../db/schema/Channel.ts';
import {
  ChannelAlternateStash,
  type AlternateStash,
  type ChannelAlternateStashRow,
} from '../../db/schema/ChannelAlternateStash.ts';
import type { DrizzleDBAccess } from '../../db/schema/index.ts';
import type { IChannelDB } from '../../db/interfaces/IChannelDB.ts';
import type { Lineup } from '../../db/derived_types/Lineup.ts';
import { KEYS } from '../../types/inject.ts';
import { LoggerFactory } from '../../util/logging/LoggerFactory.ts';
import { M3uService } from '../M3UService.ts';
import { MusicChannelRuleService } from '../musicVideo/MusicChannelRuleService.ts';
import { alternateOverlayOf } from './alternateOverlay.ts';
import { mirrorShownName } from './mirrorNames.ts';
import { pickAlternate } from './alternatePicking.ts';
import { replaceLineupRequest } from './lineupReplace.ts';

/** Something the person asked for that cannot be done, with a reason to show. */
export class AlternateError extends Error {}

/** How a new alternate's programming is started. */
export type AlternateStart =
  /** A copy of the channel's own programming, to adapt. */
  | { type: 'copy' }
  /** Nothing in it yet. */
  | { type: 'blank' }
  /** A shuffled mirror of another channel, kept in step with it. */
  | { type: 'mirror'; channelId: string }
  /**
   * A copy of another channel's programming as it is now, then independent of
   * it: the other channel can change or be deleted without affecting this.
   */
  | { type: 'copyOf'; channelId: string };

export interface AlternateInfo {
  /** The alternate's own channel id: edit it with the ordinary channel pages. */
  id: string;
  name: string;
  window: VisibilityWindow;
  order: number;
  /** Whether it is on the channel right now. */
  active: boolean;
}

export interface AlternateTransition {
  channelId: string;
  /** The alternate that was showing, if any. */
  from: string | null;
  /** The one showing now, if any. */
  to: string | null;
}

const DEFAULT_WINDOW: VisibilityWindow = {
  enabled: false,
  startMonth: 12,
  startDay: 1,
  endMonth: 12,
  endDay: 25,
};

/**
 * Alternate programming: a channel can have any number of alternates, each a
 * complete set of programming with its own dates, which replaces the channel's
 * own for those dates and gives it back afterwards. Christmas, Easter, a
 * promotion.
 *
 * An alternate is a real channel row, hidden and never listed (see
 * getAllChannels), so that it is edited with the same screens as any channel.
 * The channel it belongs to (the parent) keeps its id, number and place in
 * Plex throughout; only what is in it changes.
 *
 * Switching to an alternate first stores what the parent has (its name, icon,
 * lineup with any schedule, music rule, mirror link and ad breaks) and then
 * makes the parent match the alternate. Switching back writes the stored copy
 * back exactly. The stored copy is written before anything is changed and is
 * only deleted once the parent is whole again, so a restart halfway through
 * finishes the job instead of losing the original.
 */
@injectable()
export class ChannelAlternatesService {
  readonly #logger = LoggerFactory.child({
    className: ChannelAlternatesService.name,
  });

  /**
   * What to do after the channel's name or content changed: rebuild the
   * playlist and the guide, and let Plex know. Replaceable for tests.
   */
  afterChange: (transitions: AlternateTransition[]) => Promise<void> = async (
    transitions,
  ) => {
    await this.m3uService.regenerateCache();
    try {
      // Imported here to keep the scheduler out of this module's imports.
      const [{ GlobalScheduler }, { UpdateXmlTvTask }] = await Promise.all([
        import('../Scheduler.ts'),
        import('../../tasks/UpdateXmlTvTask.ts'),
      ]);
      const job = GlobalScheduler.getScheduledJob(UpdateXmlTvTask.ID);
      // Not awaited: it can take a while, and the switch is already done.
      job
        .runNow(true, { force: true })
        // A request for the whole guide can be lost when one is already being
        // built (two switches close together), leaving a channel's guide as it
        // was before its switch. So once it is done, each channel that
        // switched has its own guide rebuilt, which is quick and certain.
        .then(async () => {
          for (const channelId of new Set(transitions.map((t) => t.channelId))) {
            await job.runNow(true, { channelId });
          }
        })
        .catch((err: unknown) =>
          this.#logger.error(err, 'Could not refresh the guide after a switch'),
        );
    } catch (err) {
      this.#logger.error(err, 'Could not refresh the guide after a switch');
    }
  };

  /** Where "today" comes from. Replaceable so tests can pick the date. */
  clock: () => Date = () => new Date();

  /**
   * Starts a channel that rebuilds itself afresh, from `now`. Replaceable so
   * tests can see when it is asked for.
   *
   * The service that does it is fetched when needed, not injected: importing it
   * here would make a circular import with the container, which registers this
   * service while it is still loading.
   */
  startCyclesFresh: (channelId: string, now: number) => Promise<void> = async (
    channelId,
    now,
  ) => {
    const [{ container }, { SlotCycleBoundaryService }] = await Promise.all([
      import('../../container.ts'),
      import('../scheduling/SlotCycleBoundaryService.ts'),
    ]);
    await container.get(SlotCycleBoundaryService).initializeChannel(channelId, now);
  };

  constructor(
    @inject(KEYS.DrizzleDB) private db: DrizzleDBAccess,
    @inject(KEYS.ChannelDB) private channelDB: IChannelDB,
    @inject(M3uService) private m3uService: M3uService,
    @inject(MusicChannelRuleService) private rules: MusicChannelRuleService,
  ) {
    // Saving an alternate's programming can start it (it now has content, and
    // its dates are today) or must reach the channel that is showing it.
    this.channelDB.onLineupSaved((channelId) => this.#onLineupSaved(channelId));
  }

  async #onLineupSaved(channelId: string): Promise<void> {
    const row = this.db
      .select({ parent: Channel.alternateOfChannelId })
      .from(Channel)
      .where(eq(Channel.uuid, channelId))
      .get();
    if (!row?.parent) return; // an ordinary channel: nothing to do
    const transitions = await this.refresh(this.clock(), row.parent);
    if (!transitions.some((t) => t.to === channelId)) {
      await this.propagate(channelId);
    }
  }

  // --- reading -----------------------------------------------------------

  #alternateRows(parentId: string) {
    return this.db
      .select()
      .from(Channel)
      .where(eq(Channel.alternateOfChannelId, parentId))
      .orderBy(asc(Channel.alternateOrder), asc(Channel.number))
      .all();
  }

  #stashOf(channelId: string) {
    return this.db
      .select()
      .from(ChannelAlternateStash)
      .where(eq(ChannelAlternateStash.channelUuid, channelId))
      .get();
  }

  list(parentId: string): AlternateInfo[] {
    const activeId = this.#stashOf(parentId)?.alternateUuid;
    return this.#alternateRows(parentId).map((row, index) => ({
      id: row.uuid,
      name: row.name,
      window: row.visibilityWindow ?? DEFAULT_WINDOW,
      order: row.alternateOrder ?? index,
      active: row.uuid === activeId,
    }));
  }

  /** The alternate a channel is showing right now, if it is showing one. */
  activeFor(channelId: string): { alternateId: string; name: string } | null {
    const stash = this.#stashOf(channelId);
    if (!stash) return null;
    const alt = this.db
      .select({ name: Channel.name })
      .from(Channel)
      .where(eq(Channel.uuid, stash.alternateUuid))
      .get();
    return { alternateId: stash.alternateUuid, name: alt?.name ?? '' };
  }

  // --- creating, changing and removing ----------------------------------

  async create(
    parentId: string,
    options: { name: string; window: VisibilityWindow; start: AlternateStart },
  ): Promise<AlternateInfo> {
    const parent = await this.channelDB.getChannel(parentId);
    if (!parent) {
      throw new AlternateError('That channel does not exist.');
    }
    if (parent.alternateOfChannelId) {
      throw new AlternateError(
        'This is itself an alternate, and an alternate cannot have alternates.',
      );
    }

    // A mirror shuffles whatever its source is doing, and that already includes
    // the source's own alternates, so an alternate of its own has nothing to
    // add: the way to change a mirror is to change which channel it follows.
    // A channel showing a MIRROR alternate is only a mirror for the time being;
    // what counts is what it is on its own, which is the stored original.
    const showingNow = this.#stashOf(parentId);
    const ownMirrorOf = showingNow
      ? showingNow.stash.mirrorOfChannelId
      : parent.mirrorOfChannelId;
    if (ownMirrorOf) {
      throw new AlternateError(
        'This channel is a mirror: it shuffles whatever the channel it follows is showing, so it has no alternates of its own. Give that channel alternates instead, or change which channel this one follows.',
      );
    }

    let created;
    switch (options.start.type) {
      case 'copy': {
        const showing = this.activeFor(parentId);
        if (showing) {
          throw new AlternateError(
            `This channel is showing "${showing.name}" right now, so its own programming isn't there to copy. Start from blank or a mirror, or copy it once the dates end.`,
          );
        }
        created = await this.#copy(() => this.channelDB.copyChannel(parentId));
        break;
      }
      case 'blank':
        created = await this.#copy(() => this.channelDB.copyChannel(parentId));
        await this.#makeBlank(created.channel.uuid);
        break;
      case 'copyOf': {
        const sourceId = options.start.channelId;
        if (sourceId === parentId) {
          throw new AlternateError(
            "That's this channel itself: choose \"a copy of this channel's programming\" instead.",
          );
        }
        const source = await this.channelDB.getChannel(sourceId);
        if (!source || source.alternateOfChannelId) {
          throw new AlternateError('Choose an ordinary channel to copy.');
        }
        created = await this.#copy(() => this.channelDB.copyChannel(sourceId));
        break;
      }
      case 'mirror': {
        const sourceId = options.start.channelId;
        if (sourceId === parentId) {
          throw new AlternateError('A channel cannot mirror itself.');
        }
        const source = await this.channelDB.getChannel(sourceId);
        if (!source || source.alternateOfChannelId) {
          throw new AlternateError('Choose an ordinary channel to mirror.');
        }
        created = await this.#copy(() =>
          this.channelDB.copyChannel(sourceId, true, true),
        );
        break;
      }
    }

    const id = created.channel.uuid;
    const lastOrder =
      this.db
        .select({ n: max(Channel.alternateOrder) })
        .from(Channel)
        .where(eq(Channel.alternateOfChannelId, parentId))
        .get()?.n ?? -1;
    // Alternates take negative numbers, so they never use up or disturb the
    // numbering of real channels and can never clash with one.
    const lowest =
      this.db.select({ n: min(Channel.number) }).from(Channel).get()?.n ?? 0;

    this.db
      .update(Channel)
      .set({
        alternateOfChannelId: parentId,
        alternateOrder: lastOrder + 1,
        number: Math.min(-1, lowest - 1),
        name: options.name,
        visibilityWindow: options.window,
        stealth: true,
        updatedAt: +dayjs(),
      })
      .where(eq(Channel.uuid, id))
      .run();

    await this.refresh(this.clock(), parentId);
    return this.list(parentId).find((a) => a.id === id)!;
  }

  async update(
    parentId: string,
    alternateId: string,
    patch: { name?: string; window?: VisibilityWindow; order?: number },
  ): Promise<AlternateInfo> {
    this.#requireOwned(parentId, alternateId);
    this.db
      .update(Channel)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.window !== undefined ? { visibilityWindow: patch.window } : {}),
        ...(patch.order !== undefined ? { alternateOrder: patch.order } : {}),
        updatedAt: +dayjs(),
      })
      .where(eq(Channel.uuid, alternateId))
      .run();

    // New dates or order may change which alternate applies; a new name
    // reaches the channel if this alternate is on it.
    const transitions = await this.refresh(this.clock(), parentId);
    if (!transitions.some((t) => t.to === alternateId)) {
      await this.propagate(alternateId);
    }
    return this.list(parentId).find((a) => a.id === alternateId)!;
  }

  async remove(parentId: string, alternateId: string): Promise<void> {
    this.#requireOwned(parentId, alternateId);
    // Give the channel its own programming back first if it is on this one.
    if (this.#stashOf(parentId)?.alternateUuid === alternateId) {
      await this.#restore(parentId);
      await this.afterChange([
        { channelId: parentId, from: alternateId, to: null },
      ]);
    }
    await this.channelDB.deleteChannel(alternateId);
    await this.refresh(this.clock(), parentId);
  }

  /** Removes every alternate of a channel that is about to be deleted. */
  async removeAllFor(parentId: string): Promise<void> {
    // The channel is going away, so there is nothing to restore.
    this.db
      .delete(ChannelAlternateStash)
      .where(eq(ChannelAlternateStash.channelUuid, parentId))
      .run();
    for (const row of this.#alternateRows(parentId)) {
      await this.channelDB.deleteChannel(row.uuid);
    }
  }

  #requireOwned(parentId: string, alternateId: string) {
    const row = this.db
      .select({ parent: Channel.alternateOfChannelId })
      .from(Channel)
      .where(eq(Channel.uuid, alternateId))
      .get();
    if (!row || row.parent !== parentId) {
      throw new AlternateError('That alternate does not belong to this channel.');
    }
  }

  async #copy<T>(make: () => Promise<T>): Promise<T> {
    try {
      return await make();
    } catch (err) {
      const cause = (err as { cause?: unknown }).cause ?? err;
      // The mirror rules (no mirror of a mirror, none of a scheduled channel)
      // come back as a MirrorNotAllowedError: show its reason as it is.
      if (
        cause instanceof Error &&
        cause.constructor.name === 'MirrorNotAllowedError'
      ) {
        throw new AlternateError(cause.message);
      }
      throw err;
    }
  }

  async #makeBlank(channelId: string) {
    this.db
      .update(Channel)
      .set({ musicRule: null, mirrorOfChannelId: null, adBreakConfig: null })
      .where(eq(Channel.uuid, channelId))
      .run();
    await this.channelDB.saveLineup(channelId, {
      items: [],
      startTimeOffsets: [],
      schedule: null,
      scheduleSeed: null,
      scheduleProgramIds: null,
      rebuildEachCycle: null,
      cycles: null,
      nextCycleSnapshot: null,
      onDemandConfig: null as never,
    });
    await this.channelDB.setChannelPrograms(channelId, []);
  }

  // --- the switching -----------------------------------------------------

  /**
   * Makes every channel show the right alternate for `now` (or its own
   * programming, when none applies). Safe to run as often as you like: it only
   * acts when something has to change, and finishes any switch a restart
   * interrupted. Returns what changed.
   */
  async refresh(
    now: Date = this.clock(),
    onlyParentId?: string,
  ): Promise<AlternateTransition[]> {
    const parents = new Set<string>();
    for (const r of this.db
      .select({ id: Channel.alternateOfChannelId })
      .from(Channel)
      .where(isNotNull(Channel.alternateOfChannelId))
      .all()) {
      if (r.id) parents.add(r.id);
    }
    for (const r of this.db
      .select({ id: ChannelAlternateStash.channelUuid })
      .from(ChannelAlternateStash)
      .all()) {
      parents.add(r.id);
    }

    const transitions: AlternateTransition[] = [];
    for (const parentId of parents) {
      if (onlyParentId !== undefined && parentId !== onlyParentId) continue;
      try {
        const transition = await this.#reconcile(parentId, now);
        if (transition) transitions.push(transition);
      } catch (err) {
        // One channel failing mustn't stop the others being switched.
        this.#logger.error(
          err,
          'Could not switch alternates for channel %s',
          parentId,
        );
      }
    }

    // A channel's mirrors are named after it, so they change name with it.
    const renamed = this.syncMirrorNames();
    if (transitions.length > 0) {
      await this.afterChange(transitions);
    } else if (renamed > 0) {
      await this.afterChange([]);
    }
    return transitions;
  }

  async #reconcile(
    parentId: string,
    now: Date,
  ): Promise<AlternateTransition | null> {
    const alternates = this.#alternateRows(parentId);
    // An alternate with nothing in it yet (just created blank, or cleared)
    // must not blank the channel on its dates: it doesn't apply until it has
    // something to show.
    const withContent = new Set<string>();
    for (const row of alternates) {
      if ((await this.channelDB.loadLineup(row.uuid, true)).items.length > 0) {
        withContent.add(row.uuid);
      }
    }
    const desired = pickAlternate(
      alternates.flatMap((row, index) =>
        row.visibilityWindow && withContent.has(row.uuid)
          ? [
              {
                id: row.uuid,
                order: row.alternateOrder ?? index,
                window: row.visibilityWindow,
              },
            ]
          : [],
      ),
      monthDayOf(now),
    );

    const stash = await this.#convertLegacyStash(parentId, this.#stashOf(parentId));
    const current = stash?.alternateUuid ?? null;

    if (stash?.status === 'applying' && current && current === desired) {
      // A restart interrupted this switch. Finish it.
      await this.#apply(parentId, current);
      return { channelId: parentId, from: null, to: current };
    }
    if (desired === current) {
      return null;
    }

    if (desired === null) {
      await this.#restore(parentId);
    } else {
      await this.#activate(parentId, desired);
    }
    this.#logger.info(
      'Channel %s switched from %s to %s',
      parentId,
      current ?? 'its own programming',
      desired ?? 'its own programming',
    );
    return { channelId: parentId, from: current, to: desired };
  }

  /**
   * A switch made before alternates stopped replacing the channel's name left
   * the channel with the alternate's name as its own, and the real one only in
   * the stored copy. Put the real name back and show the alternate's name as
   * the display name instead, as a switch made now would.
   */
  async #convertLegacyStash(
    parentId: string,
    stash: ChannelAlternateStashRow | undefined,
  ) {
    if (!stash || (stash.stash.nameOverlay && stash.stash.displayOverlay)) {
      return stash;
    }
    const alt = this.db
      .select()
      .from(Channel)
      .where(eq(Channel.uuid, stash.alternateUuid))
      .get();
    this.db
      .update(Channel)
      .set({
        ...(stash.stash.nameOverlay
          ? {}
          : { name: stash.stash.name, alternateName: alt?.name ?? null }),
        // A switch from before thumbnails were left alone replaced the
        // channel's own; put it back and show the alternate's on top instead.
        ...(stash.stash.displayOverlay
          ? {}
          : {
              icon: stash.stash.icon,
              alternateOverlay: alt ? alternateOverlayOf(alt) : null,
            }),
        updatedAt: +dayjs(),
      })
      .where(eq(Channel.uuid, parentId))
      .run();
    this.db
      .update(ChannelAlternateStash)
      .set({ stash: { ...stash.stash, nameOverlay: true, displayOverlay: true } })
      .where(eq(ChannelAlternateStash.channelUuid, parentId))
      .run();
    this.#logger.info(
      'Converted channel %s to keep its own name and thumbnail while an alternate is showing',
      parentId,
    );
    return this.#stashOf(parentId);
  }

  async #activate(parentId: string, alternateId: string) {
    const existing = this.#stashOf(parentId);
    if (existing) {
      // Moving from one alternate straight to another: keep the stored
      // original, which is still the parent's own.
      this.db
        .update(ChannelAlternateStash)
        .set({ alternateUuid: alternateId, status: 'applying' })
        .where(eq(ChannelAlternateStash.channelUuid, parentId))
        .run();
    } else {
      const parent = await this.channelDB.getChannel(parentId);
      if (!parent) {
        throw new AlternateError(`Channel ${parentId} does not exist.`);
      }
      const stash: AlternateStash = {
        name: parent.name,
        nameOverlay: true,
        displayOverlay: true,
        icon: parent.icon,
        musicRule: parent.musicRule ?? null,
        mirrorOfChannelId: parent.mirrorOfChannelId ?? null,
        adBreakConfig: parent.adBreakConfig ?? null,
        lineup: await this.channelDB.loadLineup(parentId, true),
      };
      // Stored first, before the parent is touched.
      this.db
        .insert(ChannelAlternateStash)
        .values({
          channelUuid: parentId,
          alternateUuid: alternateId,
          status: 'applying',
          stash,
          appliedAt: +dayjs(),
        })
        .run();
    }
    await this.#apply(parentId, alternateId);
  }

  /** Makes the parent match the alternate, and marks the switch complete. */
  /**
   * A lineup that rebuilds itself (a schedule drawing from the library, with
   * "rebuild each cycle" on) is built forward from the moment it was made, one
   * stretch at a time as the guide moves on. One put in place weeks or months
   * after it was made, an alternate switched on next season or a channel's own
   * put back after the alternate's dates, would have to catch up from there, a
   * pass at a time, and leave gaps in the guide meanwhile. So start it afresh
   * from now. A fixed lineup is left as it is.
   */
  async #startFresh(channelId: string, lineup: Lineup): Promise<void> {
    if (!lineup.schedule || !lineup.rebuildEachCycle) {
      return;
    }
    try {
      await this.startCyclesFresh(channelId, this.clock().getTime());
    } catch (err) {
      // The switch itself is done and must complete. The channel is left to
      // catch up from where its lineup got to, as it would have anyway.
      this.#logger.error(
        err,
        'Could not start channel %s afresh after switching its programming',
        channelId,
      );
    }
  }

  async #apply(parentId: string, alternateId: string) {
    const alt = this.db
      .select()
      .from(Channel)
      .where(eq(Channel.uuid, alternateId))
      .get();
    if (!alt) {
      throw new AlternateError(`Alternate ${alternateId} does not exist.`);
    }
    const lineup = await this.channelDB.loadLineup(alternateId, true);

    this.db
      .update(Channel)
      .set({
        // Shown under the alternate's name; the channel's own is left alone.
        alternateName: alt.name,
        // Added on top of the channel's own thumbnail, watermark and guide
        // blocks, which stay as they are.
        alternateOverlay: alternateOverlayOf(alt),
        musicRule: alt.musicRule,
        mirrorOfChannelId: alt.mirrorOfChannelId,
        adBreakConfig: alt.adBreakConfig,
        updatedAt: +dayjs(),
      })
      .where(eq(Channel.uuid, parentId))
      .run();
    await this.channelDB.saveLineup(parentId, replaceLineupRequest(lineup));
    // Which programs belong to a channel is recorded apart from its lineup,
    // and the guide and player read that record.
    await this.channelDB.setChannelPrograms(parentId, lineup.items);
    await this.#startFresh(parentId, lineup);

    this.db
      .update(ChannelAlternateStash)
      .set({ status: 'active' })
      .where(eq(ChannelAlternateStash.channelUuid, parentId))
      .run();
  }

  async #restore(parentId: string) {
    const stash = this.#stashOf(parentId);
    if (!stash) return;
    const original = stash.stash;

    // Marked while it is being put back, so an interrupted restore is retried.
    this.db
      .update(ChannelAlternateStash)
      .set({ status: 'applying' })
      .where(eq(ChannelAlternateStash.channelUuid, parentId))
      .run();

    this.db
      .update(Channel)
      .set({
        // A switch from before names were left alone replaced the name, so put
        // that back; otherwise the channel's name is its own, possibly edited
        // since, and is not touched.
        ...(original.nameOverlay ? {} : { name: original.name }),
        alternateName: null,
        alternateOverlay: null,
        // A switch from before thumbnails were left alone replaced it.
        ...(original.displayOverlay ? {} : { icon: original.icon }),
        musicRule: original.musicRule,
        mirrorOfChannelId: original.mirrorOfChannelId,
        adBreakConfig: original.adBreakConfig,
        updatedAt: +dayjs(),
      })
      .where(eq(Channel.uuid, parentId))
      .run();
    await this.channelDB.saveLineup(
      parentId,
      replaceLineupRequest(original.lineup),
    );
    await this.channelDB.setChannelPrograms(parentId, original.lineup.items);
    await this.#startFresh(parentId, original.lineup);

    // Only now is the original safely back, so only now is the copy dropped.
    this.db
      .delete(ChannelAlternateStash)
      .where(eq(ChannelAlternateStash.channelUuid, parentId))
      .run();

    // What the channel held may be out of date: a music rule's videos may have
    // changed during the season.
    if (original.musicRule) {
      try {
        await this.rules.rebuildChannel(parentId);
      } catch (err) {
        this.#logger.warn(
          err,
          'Could not rebuild %s after restoring it',
          parentId,
        );
      }
    }
  }

  /**
   * Keeps what each mirror is shown as in step with the channel it follows: when
   * that is shown under another name (an alternate is on it), the mirror's own
   * name with the followed channel's name swapped for it; otherwise nothing.
   * See mirrorShownName. Returns how many mirrors changed.
   *
   * Only real mirrors are touched. A channel that is only a mirror for the time
   * being, because it is showing a mirror alternate, is not one.
   */
  syncMirrorNames(): number {
    const rows = this.db
      .select({
        id: Channel.uuid,
        name: Channel.name,
        alternateName: Channel.alternateName,
        shown: Channel.mirrorShownName,
        mirrorOf: Channel.mirrorOfChannelId,
        alternateOf: Channel.alternateOfChannelId,
      })
      .from(Channel)
      .all();
    const byId = new Map(rows.map((r) => [r.id, r]));
    const showing = new Set(
      this.db
        .select({ id: ChannelAlternateStash.channelUuid })
        .from(ChannelAlternateStash)
        .all()
        .map((r) => r.id),
    );

    let changed = 0;
    for (const row of rows) {
      let wanted: string | null = null;
      if (row.mirrorOf && !row.alternateOf && !showing.has(row.id)) {
        const source = byId.get(row.mirrorOf);
        if (source) {
          wanted = mirrorShownName(
            row.name,
            source.name,
            source.alternateName?.trim() || source.name,
          );
        }
      }
      if ((row.shown ?? null) !== wanted) {
        this.db
          .update(Channel)
          .set({ mirrorShownName: wanted })
          .where(eq(Channel.uuid, row.id))
          .run();
        changed++;
      }
    }
    return changed;
  }

  /** Brings mirrors' names up to date after a rename or a new mirror, and publishes them. */
  async reconcileMirrorNames(): Promise<void> {
    if (this.syncMirrorNames() > 0) {
      await this.afterChange([]);
    }
  }

  /**
   * A lineup was saved. If it belongs to an alternate that is on a channel
   * right now, carry the change across to that channel.
   */
  async propagate(channelId: string): Promise<void> {
    const showing = this.db
      .select()
      .from(ChannelAlternateStash)
      .where(
        and(
          eq(ChannelAlternateStash.alternateUuid, channelId),
          eq(ChannelAlternateStash.status, 'active'),
        ),
      )
      .all();
    for (const stash of showing) {
      await this.#apply(stash.channelUuid, channelId);
      this.syncMirrorNames();
      await this.afterChange([
        { channelId: stash.channelUuid, from: channelId, to: channelId },
      ]);
    }
  }
}
