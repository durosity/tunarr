import { describe, expect, test } from 'vitest';
import { buildChannelsM3U } from './M3UService.ts';

const christmas = { enabled: true, startMonth: 12, startDay: 1, endMonth: 12, endDay: 26 };

const channel = (
  number: number,
  name: string,
  over: {
    stealth?: boolean;
    visibilityWindow?: typeof christmas | null;
    alternateName?: string | null;
  } = {},
) => ({
  uuid: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
  number,
  name,
  icon: { path: '', duration: 0, width: 0, position: 'bottom-right' } as never,
  groupTitle: 'tunarr',
  stealth: false,
  visibilityWindow: null,
  alternateName: null,
  streamMode: 'hls' as const,
  ...over,
});

const channels = [
  channel(1, 'Everyday'),
  channel(2, 'Christmas', { visibilityWindow: christmas }),
  channel(3, 'Secret', { stealth: true }),
];

const names = (m3u: string) =>
  [...m3u.matchAll(/tvg-name="([^"]+)"/g)].map((m) => m[1]);

describe('buildChannelsM3U with date ranges', () => {
  const opts = { placeholderWhenEmpty: false, includeStealth: false };

  test('shows a seasonal channel inside its range', () => {
    const m3u = buildChannelsM3U(channels, { ...opts, now: new Date(2026, 11, 7) });
    expect(names(m3u)).toEqual(['Everyday', 'Christmas']);
  });

  test('hides it outside its range, like Stealth', () => {
    const m3u = buildChannelsM3U(channels, { ...opts, now: new Date(2026, 6, 4) });
    expect(names(m3u)).toEqual(['Everyday']);
  });

  test('flips at midnight on the last day', () => {
    expect(names(buildChannelsM3U(channels, { ...opts, now: new Date(2026, 11, 26, 23, 59) }))).toContain('Christmas');
    expect(names(buildChannelsM3U(channels, { ...opts, now: new Date(2026, 11, 27, 0, 0) }))).not.toContain('Christmas');
  });

  test('an authorised request still sees channels hidden by their date range, as with Stealth', () => {
    const m3u = buildChannelsM3U(channels, { ...opts, includeStealth: true, now: new Date(2026, 6, 4) });
    expect(names(m3u)).toEqual(['Everyday', 'Christmas', 'Secret']);
  });

  test('a channel is listed under its alternate\'s name while one is on it, and its own otherwise', () => {
    const on = [channel(7, 'Music Mix', { alternateName: 'Christmas Music Mix' })];
    const off = [channel(7, 'Music Mix')];

    const shown = buildChannelsM3U(on, { ...opts, now: new Date(2026, 11, 7) });
    expect(names(shown)).toEqual(['Christmas Music Mix']);
    expect(shown).toContain(',Christmas Music Mix\n'); // the title after the attributes too
    expect(shown).not.toContain('tvg-name="Music Mix"'); // not under its own name

    expect(names(buildChannelsM3U(off, { ...opts, now: new Date(2026, 11, 7) }))).toEqual(['Music Mix']);
  });

  test('a Stealth channel stays hidden inside its date range', () => {
    const both = [channel(5, 'Both', { stealth: true, visibilityWindow: christmas })];
    expect(names(buildChannelsM3U(both, { ...opts, now: new Date(2026, 11, 7) }))).toEqual([]);
  });
});
