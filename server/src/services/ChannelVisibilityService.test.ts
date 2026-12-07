import { describe, expect, test, vi } from 'vitest';
import { ChannelVisibilityService } from './ChannelVisibilityService.ts';

const christmas = { enabled: true, startMonth: 12, startDay: 1, endMonth: 12, endDay: 26 };

const setup = (initial: object[]) => {
  let channels = initial;
  const regenerateCache = vi.fn().mockResolvedValue(undefined);
  const service = new ChannelVisibilityService(
    { getAllChannels: async () => channels } as never,
    { regenerateCache } as never,
  );
  return { service, regenerateCache, setChannels: (c: object[]) => (channels = c) };
};

const ch = (id: string, name: string, over: object = {}) => ({
  uuid: id,
  name,
  stealth: false,
  visibilityWindow: null,
  ...over,
});

const xmas = ch('xmas', 'Christmas', { visibilityWindow: christmas });
const plain = ch('plain', 'Everyday');

describe('ChannelVisibilityService.refresh', () => {
  test('the first check always rebuilds the playlist, since the cache may predate a restart', async () => {
    const { service, regenerateCache } = setup([plain, xmas]);

    const result = await service.refresh(new Date(2026, 11, 7));

    expect(result.rebuilt).toBe(true);
    expect(regenerateCache).toHaveBeenCalledOnce();
  });

  test('does nothing while nothing crosses a boundary', async () => {
    const { service, regenerateCache } = setup([plain, xmas]);
    await service.refresh(new Date(2026, 11, 7));
    regenerateCache.mockClear();

    const result = await service.refresh(new Date(2026, 11, 8));

    expect(result).toEqual({ rebuilt: false, nowHidden: [], nowVisible: [] });
    expect(regenerateCache).not.toHaveBeenCalled();
  });

  test('rebuilds when a channel passes the end of its range, and says which', async () => {
    const { service, regenerateCache } = setup([plain, xmas]);
    await service.refresh(new Date(2026, 11, 26, 23, 55)); // still showing
    regenerateCache.mockClear();

    const result = await service.refresh(new Date(2026, 11, 27, 0, 5)); // just gone

    expect(result).toEqual({ rebuilt: true, nowHidden: ['xmas'], nowVisible: [] });
    expect(regenerateCache).toHaveBeenCalledOnce();
  });

  test('rebuilds when a channel reaches the start of its range', async () => {
    const { service, regenerateCache } = setup([plain, xmas]);
    await service.refresh(new Date(2026, 10, 30, 23, 55)); // 30 Nov: hidden
    regenerateCache.mockClear();

    const result = await service.refresh(new Date(2026, 11, 1, 0, 5));

    expect(result).toEqual({ rebuilt: true, nowHidden: [], nowVisible: ['xmas'] });
    expect(regenerateCache).toHaveBeenCalledOnce();
  });

  test('a Stealth channel inside its range counts as hidden, so toggling it also rebuilds', async () => {
    const { service, regenerateCache, setChannels } = setup([plain]);
    await service.refresh(new Date(2026, 11, 7));
    regenerateCache.mockClear();

    setChannels([{ ...plain, stealth: true }]);
    const result = await service.refresh(new Date(2026, 11, 7));

    expect(result.nowHidden).toEqual(['plain']);
    expect(regenerateCache).toHaveBeenCalledOnce();
  });

  test('a newly added channel that is hidden counts as a change', async () => {
    const { service, regenerateCache, setChannels } = setup([plain]);
    await service.refresh(new Date(2026, 6, 4));
    regenerateCache.mockClear();

    setChannels([plain, xmas]); // hidden in July
    const result = await service.refresh(new Date(2026, 6, 4));

    expect(result.nowHidden).toEqual(['xmas']);
  });
});
