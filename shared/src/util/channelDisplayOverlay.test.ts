import { describe, expect, test } from 'vitest';
import {
  channelDisplayIcon,
  channelDisplayWatermark,
  channelGuideBlocks,
} from './channelDisplayOverlay.js';

const own = { path: 'own.png', width: 1, duration: 0, position: 'bottom-right' as const };
const alt = { path: 'alt.png', width: 1, duration: 0, position: 'bottom-right' as const };
const wm = (url: string) => ({ enabled: true, url, width: 10, verticalMargin: 1, horizontalMargin: 1, duration: 0, position: 'bottom-right' as const, opacity: 100 });
const gb = (title: string) => ({ enabled: true, hours: 2, entries: [{ title, description: '' }] });

describe('what is in force for a channel', () => {
  test("is the channel's own when no alternate is on it", () => {
    const c = { icon: own, watermark: wm('own'), guideBlocks: gb('own') };
    expect(channelDisplayIcon(c).path).toBe('own.png');
    expect(channelDisplayWatermark(c)?.url).toBe('own');
    expect(channelGuideBlocks(c)?.entries[0]?.title).toBe('own');
    expect(channelDisplayIcon({ ...c, alternateOverlay: null }).path).toBe('own.png');
  });

  test("is the alternate's where it has one, and the channel's own where it has not", () => {
    const c = { icon: own, watermark: wm('own'), guideBlocks: gb('own'), alternateOverlay: { icon: alt, guideBlocks: gb('alt') } };
    expect(channelDisplayIcon(c).path).toBe('alt.png');
    expect(channelGuideBlocks(c)?.entries[0]?.title).toBe('alt');
    // no watermark of its own: the channel's carries on
    expect(channelDisplayWatermark(c)?.url).toBe('own');
  });

  test('copes with a channel that has none of them', () => {
    expect(channelDisplayIcon({})).toBeUndefined();
    expect(channelDisplayWatermark({})).toBeUndefined();
    expect(channelGuideBlocks({ guideBlocks: null })).toBeUndefined();
  });
});
