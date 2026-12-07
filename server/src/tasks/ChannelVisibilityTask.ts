import { ChannelVisibilityService } from '@/services/ChannelVisibilityService.js';
import { inject, injectable } from 'inversify';
import { SimpleTask } from './Task.ts';
import { simpleTaskDef } from './TaskRegistry.ts';

/**
 * Rebuilds the channel playlist when a channel with a date range crosses its
 * first or last day. Runs at startup too, since the cached playlist may be
 * from before a restart that spanned a boundary.
 */
@injectable()
@simpleTaskDef({
  description:
    'Rebuilds the channel playlist when a channel with a date range appears or disappears.',
})
export class ChannelVisibilityTask extends SimpleTask {
  static KEY = Symbol.for(ChannelVisibilityTask.name);
  static ID = ChannelVisibilityTask.name;
  public ID = ChannelVisibilityTask.ID;

  constructor(
    @inject(ChannelVisibilityService)
    private visibilityService: ChannelVisibilityService,
  ) {
    super();
  }

  protected async runInternal(): Promise<void> {
    await this.visibilityService.refresh();
  }
}
