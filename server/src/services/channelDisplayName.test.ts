import { describe, expect, test } from 'vitest';
import { channelDisplayName } from './channelDisplayName.ts';

describe('channelDisplayName', () => {
  test('is the channel\'s own name when no alternate is on it', () => {
    expect(channelDisplayName({ name: 'Music Mix' })).toBe('Music Mix');
    expect(channelDisplayName({ name: 'Music Mix', alternateName: null })).toBe('Music Mix');
    expect(channelDisplayName({ name: 'Music Mix', alternateName: undefined })).toBe('Music Mix');
  });

  test('is the alternate\'s name while one is on it', () => {
    expect(channelDisplayName({ name: 'Music Mix', alternateName: 'Christmas Music Mix' })).toBe(
      'Christmas Music Mix',
    );
  });

  test('a blank alternate name does not blank the channel out', () => {
    expect(channelDisplayName({ name: 'Music Mix', alternateName: '   ' })).toBe('Music Mix');
    expect(channelDisplayName({ name: 'Music Mix', alternateName: '' })).toBe('Music Mix');
  });
});
