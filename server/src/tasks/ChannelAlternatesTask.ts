import { ChannelAlternatesService } from '@/services/alternates/ChannelAlternatesService.js';
import { inject, injectable } from 'inversify';
import { SimpleTask } from './Task.ts';
import { simpleTaskDef } from './TaskRegistry.ts';

/**
 * Switches channels to their alternate programming when its dates start, and
 * back when they end. Runs at startup too, so a restart that spanned a
 * boundary, or a switch it interrupted, is put right straight away.
 */
@injectable()
@simpleTaskDef({
  description:
    "Switches channels to their alternate programming (Christmas, Easter...) on its dates, and back afterwards.",
})
export class ChannelAlternatesTask extends SimpleTask {
  static KEY = Symbol.for(ChannelAlternatesTask.name);
  static ID = ChannelAlternatesTask.name;
  public ID = ChannelAlternatesTask.ID;

  constructor(
    @inject(ChannelAlternatesService)
    private alternates: ChannelAlternatesService,
  ) {
    super();
  }

  protected async runInternal(): Promise<void> {
    await this.alternates.refresh();
  }
}
