import { mirrorShownName } from './mirrorNames.ts';

describe('mirrorShownName', () => {
  test('swaps the followed channel\'s shown name into the mirror\'s', () => {
    expect(mirrorShownName('Music Mix 2', 'Music Mix', 'Christmas Music Mix')).toBe('Christmas Music Mix 2');
    expect(mirrorShownName('Music Mix 4', 'Music Mix', 'Christmas Music Mix')).toBe('Christmas Music Mix 4');
  });

  test('keeps whatever comes before and after the followed channel\'s name', () => {
    expect(mirrorShownName('Backup: Music Mix (shuffled)', 'Music Mix', 'Easter Music Mix')).toBe('Backup: Easter Music Mix (shuffled)');
  });

  test('is not fussy about capital letters', () => {
    expect(mirrorShownName('music mix 2', 'Music Mix', 'Christmas Music Mix')).toBe('Christmas Music Mix 2');
  });

  test('is the mirror\'s own name (null) when the followed channel is under its own', () => {
    expect(mirrorShownName('Music Mix 2', 'Music Mix', 'Music Mix')).toBeNull();
    expect(mirrorShownName('Music Mix 2', 'Music Mix', '  ')).toBeNull();
  });

  test('is the mirror\'s own name (null) when it is not named after what it follows', () => {
    expect(mirrorShownName('Shuffle 2', 'Music Mix', 'Christmas Music Mix')).toBeNull();
    expect(mirrorShownName('Shuffle 2', '', 'Christmas Music Mix')).toBeNull();
  });

  test('only the first match is swapped', () => {
    expect(mirrorShownName('Mix Mix', 'Mix', 'Big Mix')).toBe('Big Mix Mix');
  });
});
