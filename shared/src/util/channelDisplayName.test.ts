import { describe, expect, test } from 'vitest';
import { channelDisplayName } from './channelDisplayName.js';

describe('channelDisplayName', () => {
  test("is the channel's own name when no alternate is on it", () => {
    expect(channelDisplayName({ name: 'Music Mix' })).toBe('Music Mix');
    expect(channelDisplayName({ name: 'Music Mix', alternateName: null })).toBe('Music Mix');
    expect(channelDisplayName({ name: 'Music Mix', alternateName: undefined })).toBe('Music Mix');
  });

  test("is the alternate's name while one is on it", () => {
    expect(
      channelDisplayName({ name: 'Music Mix', alternateName: 'Christmas Music Mix' }),
    ).toBe('Christmas Music Mix');
  });

  test('a blank alternate name never blanks the channel out', () => {
    expect(channelDisplayName({ name: 'Music Mix', alternateName: '   ' })).toBe('Music Mix');
    expect(channelDisplayName({ name: 'Music Mix', alternateName: '' })).toBe('Music Mix');
  });

  test("a mirror is shown under the name worked out for it, while there is one", () => {
    expect(
      channelDisplayName({ name: 'Music Mix 2', mirrorShownName: 'Christmas Music Mix 2' }),
    ).toBe('Christmas Music Mix 2');
    expect(channelDisplayName({ name: 'Music Mix 2', mirrorShownName: null })).toBe('Music Mix 2');
    expect(channelDisplayName({ name: 'Music Mix 2', mirrorShownName: '  ' })).toBe('Music Mix 2');
  });

  test("an alternate's name comes before a mirror's", () => {
    expect(
      channelDisplayName({ name: 'Mix', alternateName: 'Alt', mirrorShownName: 'Mirror' }),
    ).toBe('Alt');
  });
});
