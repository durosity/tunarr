import type { AdBreakConfig, GuideBlocks } from '@tunarr/types/schemas';

/**
 * What to store for an ad break config that came in with a channel save.
 *
 * The edit form sends a "disabled, no filler list chosen" config for a
 * channel that has never had ad breaks. That is the absence of a config, not
 * a config, so it isn't stored (and clears one that was there). `undefined`,
 * meaning the request didn't mention it, leaves it unchanged.
 */
export function normalizeAdBreakConfig(
  config: AdBreakConfig | undefined,
): AdBreakConfig | null | undefined {
  if (config === undefined) {
    return undefined;
  }
  return !config.enabled && config.fillerListId === '' ? null : config;
}

/**
 * What to store for guide blocks that came in with a channel save.
 *
 * The edit form sends a block config for every channel, even one that never
 * had any. A config that is switched off and has no text written in it is the
 * absence of a config, so it isn't stored (and clears one that was there). One
 * that is switched off but has text is kept, so the text isn't lost by turning
 * the blocks off for a while. Text is trimmed. `undefined`, meaning the request
 * didn't mention it, leaves it unchanged.
 */
export function normalizeGuideBlocks(
  config: GuideBlocks | undefined | null,
): GuideBlocks | null | undefined {
  if (config === undefined) {
    return undefined;
  }
  if (config === null) {
    return null;
  }
  const entries = config.entries.map((e) => ({
    title: e.title.trim(),
    description: e.description.trim(),
  }));
  const blank = entries.every((e) => e.title === '' && e.description === '');
  if (!config.enabled && blank) {
    return null;
  }
  return { ...config, entries };
}
