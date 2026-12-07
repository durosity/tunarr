import { AdBreakConfigSchema } from '@tunarr/types/schemas';
import { describe, expect, test } from 'vitest';
import { normalizeAdBreakConfig } from './normalizeChannelConfig.ts';

const uuid = '11111111-1111-4111-8111-111111111111';

// Exactly what the channel edit form sends for a channel with no ad breaks.
const FORM_DEFAULT = {
  enabled: false,
  fillerListId: '',
  everyNItems: 3,
  target: { mode: 'count', adCount: 1 },
} as const;

describe('AdBreakConfigSchema', () => {
  test('accepts what the edit form sends for a channel with no ad breaks', () => {
    // Rejecting this made every channel save fail with a 400.
    expect(AdBreakConfigSchema.safeParse(FORM_DEFAULT).success).toBe(true);
  });

  test('accepts an enabled config with a real filler list', () => {
    expect(
      AdBreakConfigSchema.safeParse({ ...FORM_DEFAULT, enabled: true, fillerListId: uuid })
        .success,
    ).toBe(true);
  });

  test('still requires a filler list once ad breaks are enabled', () => {
    const result = AdBreakConfigSchema.safeParse({ ...FORM_DEFAULT, enabled: true });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['fillerListId']);
  });

  test('a disabled config may keep its filler list', () => {
    expect(
      AdBreakConfigSchema.safeParse({ ...FORM_DEFAULT, fillerListId: uuid }).success,
    ).toBe(true);
  });

  test('rejects an id that is neither empty nor a UUID', () => {
    expect(
      AdBreakConfigSchema.safeParse({ ...FORM_DEFAULT, fillerListId: 'not-a-uuid' }).success,
    ).toBe(false);
  });
});

describe('normalizeAdBreakConfig', () => {
  test('a request that did not mention it leaves it alone', () => {
    expect(normalizeAdBreakConfig(undefined)).toBeUndefined();
  });

  test('the form default for a channel with no ad breaks means no config', () => {
    expect(normalizeAdBreakConfig(FORM_DEFAULT)).toBeNull();
  });

  test('a real config is kept, enabled or not', () => {
    const on = { ...FORM_DEFAULT, enabled: true, fillerListId: uuid };
    const off = { ...FORM_DEFAULT, fillerListId: uuid };
    expect(normalizeAdBreakConfig(on)).toBe(on);
    expect(normalizeAdBreakConfig(off)).toBe(off);
  });
});
