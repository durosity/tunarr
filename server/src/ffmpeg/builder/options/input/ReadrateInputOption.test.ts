import { FfmpegCapabilities } from '../../capabilities/FfmpegCapabilities.ts';
import { KnownFfmpegOptions } from '../KnownFfmpegOptions.ts';
import {
  DefaultHlsWrapInitialBurstSeconds,
  hlsWrapInitialBurstSeconds,
  ReadrateCatchupSpeed,
  ReadrateInputOption,
} from './ReadrateInputOption.ts';

function capabilitiesWith(...options: string[]) {
  return new FfmpegCapabilities(
    new Set(options),
    new Map(),
    new Set(),
    new Set(),
  );
}

describe('ReadrateInputOption', () => {
  test('omits the catch-up rate when ffmpeg lacks the option', () => {
    const option = new ReadrateInputOption(capabilitiesWith(), 0);

    expect(option.options()).toEqual(['-readrate', '1']);
  });

  test('sets a high catch-up rate when ffmpeg supports it', () => {
    const option = new ReadrateInputOption(
      capabilitiesWith(KnownFfmpegOptions.ReadrateCatchup),
      0,
    );

    expect(option.options()).toEqual([
      '-readrate',
      '1',
      '-readrate_catchup',
      `${ReadrateCatchupSpeed}`,
    ]);
  });

  test('keeps the catch-up rate at or above the readrate', () => {
    const option = new ReadrateInputOption(
      capabilitiesWith(KnownFfmpegOptions.ReadrateCatchup),
      0,
      ReadrateCatchupSpeed * 2,
    );

    expect(option.options()).toContain(`${ReadrateCatchupSpeed * 2}`);
    expect(option.options()).not.toContain(`${ReadrateCatchupSpeed}`);
  });

  test('sets both the initial burst and the catch-up rate', () => {
    const option = new ReadrateInputOption(
      capabilitiesWith(
        KnownFfmpegOptions.ReadrateInitialBurst,
        KnownFfmpegOptions.ReadrateCatchup,
      ),
      60,
    );

    expect(option.options()).toEqual([
      '-readrate',
      '1',
      '-readrate_initial_burst',
      '60',
      '-readrate_catchup',
      `${ReadrateCatchupSpeed}`,
    ]);
  });
});

describe('hlsWrapInitialBurstSeconds', () => {
  test('is a few seconds by default, so a client can fill its queue straight away', () => {
    expect(hlsWrapInitialBurstSeconds(undefined)).toBe(
      DefaultHlsWrapInitialBurstSeconds,
    );
    expect(DefaultHlsWrapInitialBurstSeconds).toBeGreaterThan(0);
    expect(hlsWrapInitialBurstSeconds('')).toBe(DefaultHlsWrapInitialBurstSeconds);
    expect(hlsWrapInitialBurstSeconds('   ')).toBe(
      DefaultHlsWrapInitialBurstSeconds,
    );
  });

  test('can be set, including to 0 to turn the head start off', () => {
    expect(hlsWrapInitialBurstSeconds('12')).toBe(12);
    expect(hlsWrapInitialBurstSeconds('4.5')).toBe(4.5);
    expect(hlsWrapInitialBurstSeconds('0')).toBe(0);
  });

  test('ignores nonsense rather than breaking streams', () => {
    for (const bad of ['abc', '-3', 'NaN', 'Infinity', '1e999']) {
      expect(hlsWrapInitialBurstSeconds(bad)).toBe(
        DefaultHlsWrapInitialBurstSeconds,
      );
    }
  });

  test('never sends more than most of what a stream has prepared', () => {
    expect(hlsWrapInitialBurstSeconds('999')).toBe(20);
  });
});
