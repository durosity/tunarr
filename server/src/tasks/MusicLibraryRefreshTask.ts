import { MusicLibraryRefreshService } from '@/services/musicVideo/MusicLibraryRefreshService.js';
import { inject, injectable } from 'inversify';
import { SimpleTask } from './Task.ts';
import { simpleTaskDef } from './TaskRegistry.ts';

/**
 * Looks up new music videos and rebuilds the music channels, so changes to the
 * video list are picked up without anyone starting anything.
 */
@injectable()
@simpleTaskDef({
  description:
    'Looks up new music videos and rebuilds rule-based music channels after the video list changes.',
})
export class MusicLibraryRefreshTask extends SimpleTask {
  static KEY = Symbol.for(MusicLibraryRefreshTask.name);
  static ID = MusicLibraryRefreshTask.name;
  public ID = MusicLibraryRefreshTask.ID;

  constructor(
    @inject(MusicLibraryRefreshService)
    private refreshService: MusicLibraryRefreshService,
  ) {
    super();
  }

  protected async runInternal(): Promise<void> {
    await this.refreshService.refresh();
  }
}
