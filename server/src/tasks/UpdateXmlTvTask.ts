import type { IChannelDB } from '@/db/interfaces/IChannelDB.js';
import type { ISettingsDB } from '@/db/interfaces/ISettingsDB.js';
import { MediaSourceDB } from '@/db/mediaSourceDB.js';
import { MediaSourceApiFactory } from '@/external/MediaSourceApiFactory.js';
import { TVGuideService } from '@/services/TvGuideService.js';
import { KEYS } from '@/types/inject.js';
import { isNonEmptyString, mapAsyncSeq } from '@/util/index.js';
import { InjectLogger } from '@/util/inject.js';
import type { Logger } from '@/util/logging/LoggerFactory.js';
import { globalOptions, serverOptions } from '@/globals.js';
import { isChannelHidden } from '@/services/channelVisibility.js';
import { syncPlexChannels } from '@/services/plex/plexChannelSync.js';
import { FileSyncStore } from '@/services/plex/plexChannelSyncStore.js';
import type { PlexApiClient } from '@/external/plex/PlexApiClient.js';
import type { PlexDvr } from '@tunarr/types/plex';
import dayjs from 'dayjs';
import { inject, injectable, LazyServiceIdentifier } from 'inversify';
import z from 'zod';
import { EventService } from '../services/EventService.ts';
import { GlobalScheduler } from '../services/Scheduler.ts';
import type { Maybe } from '../types/util.ts';
import { SubtitleExtractorTask } from './SubtitleExtractorTask.ts';
import { Task2 } from './Task.js';
import { taskDef } from './TaskRegistry.ts';

const UpdateXmlTvTaskRequest = z
  .object({
    channelId: z.string().optional(),
    // Rebuild every channel even if its guide looks fresh. Only meaningful
    // without a channelId: a targeted refresh is always forced.
    force: z.boolean().optional(),
  })
  .optional();

export type UpdateXmlTvTaskRequest = z.infer<typeof UpdateXmlTvTaskRequest>;

@injectable()
@taskDef({
  description: 'Generates Tunarr guide data and writes an updated EPG',
  schema: UpdateXmlTvTaskRequest,
})
export class UpdateXmlTvTask extends Task2<typeof UpdateXmlTvTaskRequest> {
  public static ID = UpdateXmlTvTask.name;
  public ID = UpdateXmlTvTask.ID;
  schema = UpdateXmlTvTaskRequest;

  @InjectLogger() declare protected readonly logger: Logger;

  constructor(
    @inject(KEYS.SettingsDB) private settingsDB: ISettingsDB,
    @inject(TVGuideService) private guideService: TVGuideService,
    @inject(MediaSourceDB) private mediaSourceDB: MediaSourceDB,
    @inject(new LazyServiceIdentifier(() => MediaSourceApiFactory))
    private mediaSourceApiFactory: MediaSourceApiFactory,
    @inject(EventService) private eventService: EventService,
    @inject(KEYS.ChannelDB) private channelDB: IChannelDB,
  ) {
    super();
    this.logger.setBindings({ task: UpdateXmlTvTask.ID });
  }

  /**
   * Ticks and matches in Plex any channel it has not been offered yet, when
   * that is switched on for the server (PUT /plex-sync/auto). It only adds:
   * what is ticked stays ticked, and a channel unticked on purpose is not
   * ticked again.
   */
  private async addNewChannelsToPlex(
    plexServer: { uuid: string; name: string },
    plex: PlexApiClient,
    attempt: number = 0,
  ): Promise<void> {
    try {
      const store = new FileSyncStore(globalOptions().databaseDirectory);
      const state = store.load(plexServer.uuid);
      if (!state.enabled) {
        return;
      }
      const tunerNumbers = (await this.channelDB.getAllChannels())
        .filter((c) => !isChannelHidden(c))
        .map((c) => c.number);
      const r = await syncPlexChannels({
        plex,
        tunerNumbers,
        tunarrPort: serverOptions().port,
        state,
        store,
        sourceId: plexServer.uuid,
      });
      if (r.applied) {
        this.logger.info(
          'Added channel(s) %s to Plex %s (%s). Backup of the previous list: %s',
          r.plan?.added.join(', '),
          plexServer.name,
          r.verified ? 'checked' : 'NOT confirmed by Plex',
          r.backup,
        );
      }
      // A new channel's guide entry reaches Plex a little after the guide is
      // reloaded, so try again shortly for any that were not ready.
      if (
        attempt < 3 &&
        r.plan?.leftAlone.some((l) => l.reason === 'no-guide-yet')
      ) {
        setTimeout(
          () => void this.addNewChannelsToPlex(plexServer, plex, attempt + 1),
          90_000,
        ).unref();
      }
    } catch (err) {
      this.logger.error(
        err,
        `Couldn't add new channels to Plex ${plexServer.name}. This is NOT related to playback.`,
      );
    }
  }

  get taskName() {
    return UpdateXmlTvTask.name;
  }

  protected runInternal(request: Maybe<UpdateXmlTvTaskRequest>): Promise<void> {
    return this.updateXmlTv(request?.channelId, request?.force);
  }

  private async updateXmlTv(channelId?: string, force: boolean = false) {
    try {
      const xmltvSettings = this.settingsDB.xmlTvSettings();

      // Round start time down to the nearest hour so guide boundaries align
      // with the hour-granular requests made by the UI and other consumers.
      // Extend the duration by the fractional hour we went back so the guide
      // end time — and therefore coverage before the next scheduled run — is
      // identical to what it would have been without rounding.
      const now = dayjs();
      const startTime = now.startOf('hour');
      const extraDuration = dayjs.duration(now.diff(startTime));
      const guideDuration = dayjs
        .duration({ hours: xmltvSettings.programmingHours })
        .add(extraDuration);

      if (isNonEmptyString(channelId)) {
        // Force the rebuild: a targeted refresh is only requested when that
        // channel's programming actually changed, so the staleness guard in
        // buildChannelGuide would only be able to skip work we know is needed.
        await this.guideService.refreshGuide(
          guideDuration,
          channelId,
          true,
          true,
          startTime.valueOf(),
        );
      } else {
        await this.guideService.buildAllChannels(
          guideDuration,
          force,
          startTime.valueOf(),
        );
      }

      // The hourly extraction run fires on the same tick as scheduled guide
      // updates. A second run would repeat the same work alongside it.
      const subtitleJob = GlobalScheduler.getScheduledJob(
        SubtitleExtractorTask.ID,
      );
      if (subtitleJob.running) {
        this.logger.debug(
          'Subtitle extraction is already running, so the guide update will not start another run',
        );
      } else {
        subtitleJob.runNow(true).catch((err) => this.logger.error(err));
      }

      this.logger.info('XMLTV Updated at %s', dayjs().format());

      // Notify native clients that the schedule has changed
      if (isNonEmptyString(channelId)) {
        this.eventService.push({
          type: 'channel_schedule_changed',
          level: 'info',
          channelId,
        });
      } else {
        const allChannels = await this.channelDB.getAllChannels();
        for (const channel of allChannels) {
          this.eventService.push({
            type: 'channel_schedule_changed',
            level: 'info',
            channelId: channel.uuid,
          });
        }
      }
    } catch (err) {
      this.logger.error(err, 'Unable to update TV guide');
      return;
    }

    const allMediaSources = await this.mediaSourceDB.findByType('plex');

    await mapAsyncSeq(allMediaSources, async (plexServer) => {
      const plex =
        await this.mediaSourceApiFactory.getPlexApiClientForMediaSource(
          plexServer,
        );
      let dvrs: PlexDvr[] = [];

      if (!plexServer.sendGuideUpdates) {
        return;
      }

      try {
        dvrs = await plex.getDvrs(); // Refresh guide and channel mappings
      } catch (err) {
        this.logger.error(
          err,
          `Couldn't get DVRS list from ${plexServer.name}. This error will prevent 'refresh guide' or 'refresh channels' from working for this Plex server. But it is NOT related to playback issues.`,
        );
        return;
      }

      if (dvrs.length === 0) {
        return;
      }

      if (plexServer.sendGuideUpdates) {
        try {
          await plex.refreshGuide(dvrs);
        } catch (err) {
          this.logger.error(
            err,
            `Couldn't tell Plex ${plexServer.name} to refresh guide for some reason. This error will prevent 'refresh guide' from working for this Plex server. But it is NOT related to playback issues.`,
          );
        }
        await this.addNewChannelsToPlex(plexServer, plex);
      }
    });
  }
}
