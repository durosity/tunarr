import { alternateOverlayOf } from './alternateOverlay.ts';

const icon = (path: string) => ({ path });

describe('alternateOverlayOf', () => {
  test('adds nothing when the alternate has nothing of its own', () => {
    expect(alternateOverlayOf({ icon: icon(''), watermark: null, guideBlocks: null })).toBeNull();
    expect(alternateOverlayOf({})).toBeNull();
  });

  test('a thumbnail counts once it has a path, and blank or whitespace does not', () => {
    expect(alternateOverlayOf({ icon: icon('https://x/a.png') })?.icon?.path).toBe('https://x/a.png');
    expect(alternateOverlayOf({ icon: icon('   ') })).toBeNull();
  });

  test('a watermark or guide blocks count only while switched on', () => {
    expect(alternateOverlayOf({ watermark: { enabled: false } })).toBeNull();
    expect(alternateOverlayOf({ guideBlocks: { enabled: false } })).toBeNull();
    const overlay = alternateOverlayOf({ watermark: { enabled: true }, guideBlocks: { enabled: true } });
    expect(overlay?.watermark?.enabled).toBe(true);
    expect(overlay?.guideBlocks?.enabled).toBe(true);
    expect(overlay?.icon).toBeUndefined();
  });
});
