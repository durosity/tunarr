import { describe, expect, test } from 'vitest';
import { buildChannelMapQuery, planChannelMap } from './plexChannelMap.ts';

describe('buildChannelMapQuery', () => {
  test('is exactly what Plex Web sends when it saves', () => {
    // Taken from a real save of the Channel Matching screen (Plex debug log).
    expect(buildChannelMapQuery([1, 17, 51, 52])).toBe(
      'channelsEnabled=1%2C17%2C51%2C52' +
        '&channelMappingByKey%5B1%5D=C1.49.tunarr.com&channelMapping%5B1%5D=1' +
        '&channelMappingByKey%5B17%5D=C17.104.tunarr.com&channelMapping%5B17%5D=17' +
        '&channelMappingByKey%5B51%5D=C51.102.tunarr.com&channelMapping%5B51%5D=51' +
        '&channelMappingByKey%5B52%5D=C52.103.tunarr.com&channelMapping%5B52%5D=52',
    );
  });
});

describe('planChannelMap', () => {
  const base = { tunerNumbers: [1, 2, 3, 4, 5], offered: [] as number[] };

  test('adds new channels and keeps everything already ticked', () => {
    const plan = planChannelMap({ ...base, enabled: [1, 2] });
    expect(plan.added).toEqual([3, 4, 5]);
    expect(plan.send).toEqual([1, 2, 3, 4, 5]);
  });

  test('never drops a ticked channel, even one Tunarr no longer lists', () => {
    const plan = planChannelMap({ ...base, enabled: [1, 9] });
    expect(plan.send).toContain(9);
    expect(plan.send).toContain(1);
  });

  test('does not tick again a channel that was offered and then ticked off', () => {
    const plan = planChannelMap({ ...base, enabled: [1], offered: [3] });
    expect(plan.added).toEqual([2, 4, 5]);
    expect(plan.leftAlone).toContainEqual({ number: 3, reason: 'previously-offered' });
  });

  test('leaves alone the channels it is told to', () => {
    const plan = planChannelMap({ ...base, enabled: [1], exclude: [2] });
    expect(plan.added).toEqual([3, 4, 5]);
    expect(plan.leftAlone).toContainEqual({ number: 2, reason: 'excluded' });
  });

  test('waits for Plex to scan a new channel, and to hold its guide entry', () => {
    const plan = planChannelMap({
      ...base,
      enabled: [1],
      plexTuner: [1, 2, 3],
      plexGuideIds: ['C2.50.tunarr.com'],
    });
    expect(plan.added).toEqual([2]);
    expect(plan.leftAlone).toContainEqual({ number: 3, reason: 'no-guide-yet' });
    expect(plan.leftAlone).toContainEqual({ number: 4, reason: 'not-scanned-by-plex' });
  });

  test('sends only ticked channels Plex still has, like its own screen', () => {
    const plan = planChannelMap({ ...base, enabled: [1, 9], plexTuner: [1, 2] });
    expect(plan.send).not.toContain(9);
  });

  test('changes nothing when there is nothing new', () => {
    const plan = planChannelMap({ ...base, enabled: [1, 2, 3, 4, 5] });
    expect(plan.added).toEqual([]);
    expect(plan.send).toEqual([1, 2, 3, 4, 5]);
  });
});
