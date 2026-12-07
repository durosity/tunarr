import type { AdBreakConfig } from '@tunarr/types/schemas';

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
