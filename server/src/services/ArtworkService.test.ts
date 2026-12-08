import { tag } from '@tunarr/types';
import axios from 'axios';
import type { FastifyReply } from 'fastify';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { anything, instance, mock, when } from 'ts-mockito';
import { v4 } from 'uuid';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { IProgramDB } from '../db/interfaces/IProgramDB.ts';
import type { MediaSourceDB } from '../db/mediaSourceDB.ts';
import type { Artwork } from '../db/schema/Artwork.ts';
import type { MediaSourceId } from '../db/schema/base.ts';
import type { DrizzleDBAccess } from '../db/schema/index.ts';
import { ArtworkService } from './ArtworkService.ts';
import type { FeatureFlagService } from './FeatureFlagService.ts';
import type { ImageCache } from './ImageCache.ts';

function makeService(opts: {
  program: Record<string, unknown> | undefined;
  mediaSource?: { uri: string; type: string; accessToken: string };
  imageCache?: ImageCache;
}) {
  const programDB = mock<IProgramDB>();
  const mediaSourceDB = mock<MediaSourceDB>();

  when(programDB.getProgramById(anything())).thenResolve(opts.program as never);
  when(programDB.getProgramGrouping(anything())).thenResolve(
    undefined as never,
  );
  when(mediaSourceDB.getById(anything())).thenResolve(
    (opts.mediaSource ?? undefined) as never,
  );

  return new ArtworkService(
    opts.imageCache ?? instance(mock<ImageCache>()),
    instance(programDB),
    instance(mock<DrizzleDBAccess>()),
    instance(mediaSourceDB),
    instance(mock<FeatureFlagService>()),
  );
}

const mediaSourceId = tag<MediaSourceId>(v4());

describe('ArtworkService artwork derivation', () => {
  test('derives a plex artwork url when the program has no artwork row', async () => {
    const service = makeService({
      program: {
        artwork: [],
        type: 'movie',
        mediaSourceId,
        externalKey: 'abc123',
        sourceType: 'plex',
      },
      mediaSource: {
        uri: 'http://plex.local:32400',
        type: 'plex',
        accessToken: 'plex-token',
      },
    });

    const result = await service.resolveArtwork(v4(), 'program', 'poster');

    expect(result.kind).toBe('url');
    if (result.kind !== 'url') return;
    expect(result.url).toBe(
      'http://plex.local:32400/library/metadata/abc123/thumb',
    );
    // The token travels as a header, never on the URL itself.
    expect(result.headers).toEqual({ 'X-Plex-Token': 'plex-token' });
    expect(result.url).not.toContain('plex-token');
  });

  test('derives a jellyfin artwork url', async () => {
    const service = makeService({
      program: {
        artwork: [],
        type: 'movie',
        mediaSourceId,
        externalKey: 'item-9',
        sourceType: 'jellyfin',
      },
      mediaSource: {
        uri: 'http://jf.local:8096',
        type: 'jellyfin',
        accessToken: 'jf-token',
      },
    });

    const result = await service.resolveArtwork(v4(), 'program', 'poster');

    expect(result.kind).toBe('url');
    if (result.kind !== 'url') return;
    expect(result.url).toBe('http://jf.local:8096/Items/item-9/Images/Primary');
    expect(result.headers).toEqual({ 'X-Emby-Token': 'jf-token' });
  });

  test('returns not-found when the program has no media source', async () => {
    const service = makeService({
      program: {
        artwork: [],
        type: 'movie',
        mediaSourceId: null,
        externalKey: 'abc123',
        sourceType: 'plex',
      },
    });

    const result = await service.resolveArtwork(v4(), 'program', 'poster');

    expect(result.kind).toBe('not-found');
  });

  test('returns not-found for a local source, which has no remote artwork url', async () => {
    const service = makeService({
      program: {
        artwork: [],
        type: 'movie',
        mediaSourceId,
        externalKey: '/media/movie.mkv',
        sourceType: 'local',
      },
      mediaSource: {
        uri: '',
        type: 'local',
        accessToken: '',
      },
    });

    const result = await service.resolveArtwork(v4(), 'program', 'poster');

    expect(result.kind).toBe('not-found');
  });

  test('returns not-found when the program does not exist', async () => {
    const service = makeService({ program: undefined });

    const result = await service.resolveArtwork(v4(), 'program', 'poster');

    expect(result.kind).toBe('not-found');
  });
});

function storedArt(artworkType: Artwork['artworkType']): Artwork {
  return {
    artworkType,
    sourcePath: `/media/video-${artworkType}.jpg`,
    cachePath: `cache-${artworkType}`,
  } as unknown as Artwork;
}

const localMediaSource = { uri: '', type: 'local', accessToken: '' };

describe('ArtworkService stored artwork fallback', () => {
  test('serves a local other video thumbnail when a poster is requested', async () => {
    const service = makeService({
      program: {
        artwork: [storedArt('thumbnail')],
        type: 'other_video',
        mediaSourceId,
        externalKey: '/media/video.mkv',
        sourceType: 'local',
      },
      mediaSource: localMediaSource,
    });

    const result = await service.resolveArtwork(v4(), 'program', 'fanart', [
      'poster',
    ]);

    expect(result.kind).toBe('file');
    if (result.kind !== 'file') return;
    expect(result.artworkType).toBe('thumbnail');
  });

  test('prefers the requested type over the stored fallback order', async () => {
    const service = makeService({
      program: {
        artwork: [storedArt('poster'), storedArt('banner')],
        type: 'movie',
        mediaSourceId,
        externalKey: '/media/movie.mkv',
        sourceType: 'local',
      },
      mediaSource: localMediaSource,
    });

    const result = await service.resolveArtwork(v4(), 'program', 'banner');

    expect(result.kind).toBe('file');
    if (result.kind !== 'file') return;
    expect(result.artworkType).toBe('banner');
  });

  test('does not stand a logo in for a display image', async () => {
    const service = makeService({
      program: {
        artwork: [storedArt('logo')],
        type: 'other_video',
        mediaSourceId,
        externalKey: '/media/video.mkv',
        sourceType: 'local',
      },
      mediaSource: localMediaSource,
    });

    const result = await service.resolveArtwork(v4(), 'program', 'poster');

    expect(result.kind).toBe('not-found');
  });

  test('prefers the source-derived url over an unrelated stored type', async () => {
    const service = makeService({
      program: {
        artwork: [storedArt('fanart')],
        type: 'movie',
        mediaSourceId,
        externalKey: 'abc123',
        sourceType: 'plex',
      },
      mediaSource: {
        uri: 'http://plex.local:32400',
        type: 'plex',
        accessToken: 'plex-token',
      },
    });

    const result = await service.resolveArtwork(v4(), 'program', 'poster');

    expect(result.kind).toBe('url');
  });
});

const artworkCacheDir = mkdtempSync(join(tmpdir(), 'tunarr-artwork-'));

describe('ArtworkService cached artwork files', () => {
  function serviceWithCache(cacheFilePath: string, sourcePath: string) {
    return makeService({
      program: {
        artwork: [{ ...storedArt('poster'), sourcePath } as unknown as Artwork],
        type: 'movie',
        mediaSourceId,
        externalKey: '/media/movie.mkv',
        sourceType: 'local',
      },
      mediaSource: localMediaSource,
      imageCache: {
        getImagePath: vi.fn().mockReturnValue(cacheFilePath),
      } as unknown as ImageCache,
    });
  }

  test('falls back to the source path when the cached file is gone', async () => {
    const missingCachePath = join(artworkCacheDir, 'missing-poster.png');
    const sourcePath = '/media/local/poster.jpg';

    expect(existsSync(missingCachePath)).toBe(false);

    const result = await serviceWithCache(
      missingCachePath,
      sourcePath,
    ).resolveArtwork(v4(), 'program', 'poster');

    expect(result).toEqual({
      kind: 'file',
      path: sourcePath,
      artworkType: 'poster',
    });
  });

  test('still serves the cached file when it exists', async () => {
    const cachePath = join(artworkCacheDir, 'present-poster.png');
    writeFileSync(cachePath, '');

    const result = await serviceWithCache(
      cachePath,
      '/media/local/poster.jpg',
    ).resolveArtwork(v4(), 'program', 'poster');

    expect(result).toEqual({
      kind: 'file',
      path: cachePath,
      artworkType: 'poster',
    });
  });

  test('falls back to the remote url when the cached file is gone', async () => {
    const missingCachePath = join(artworkCacheDir, 'missing-remote-poster.png');
    const remoteSourcePath = 'http://plex.local:32400/library/metadata/1/thumb';

    expect(existsSync(missingCachePath)).toBe(false);

    const service = makeService({
      program: {
        artwork: [
          {
            ...storedArt('poster'),
            sourcePath: remoteSourcePath,
          } as unknown as Artwork,
        ],
        type: 'movie',
        mediaSourceId,
        externalKey: 'abc123',
        sourceType: 'plex',
      },
      mediaSource: {
        uri: 'http://plex.local:32400',
        type: 'plex',
        accessToken: 'plex-token',
      },
      imageCache: {
        getImagePath: vi.fn().mockReturnValue(missingCachePath),
      } as unknown as ImageCache,
    });

    const result = await service.resolveArtwork(v4(), 'program', 'poster');

    expect(result.kind).toBe('url');
    if (result.kind !== 'url') return;
    expect(result.url).toBe(remoteSourcePath);
    expect(result.headers).toEqual({ 'X-Plex-Token': 'plex-token' });
  });
});

const ACCESS_TOKEN = 'super-secret-media-server-token';
const SOURCE_PATH = 'http://plex.local:32400/library/metadata/1/thumb/2';

/**
 * A service whose program already has a stored artwork row, so nothing is
 * derived. Covers the path every artwork request takes, derived or not.
 */
function makeStoredArtworkService(
  sourceType: 'plex' | 'jellyfin' | 'emby' | 'local',
) {
  const programDB = {
    getProgramById: vi.fn().mockResolvedValue({
      artwork: [
        {
          artworkType: 'poster',
          sourcePath: SOURCE_PATH,
          cachePath: null,
        } as unknown as Artwork,
      ],
      mediaSourceId: 'media-source-1' as MediaSourceId,
    }),
    getProgramGrouping: vi.fn().mockResolvedValue(undefined),
  } as unknown as IProgramDB;

  const mediaSourceDB = {
    getById: vi.fn().mockResolvedValue({
      type: sourceType,
      accessToken: ACCESS_TOKEN,
    }),
  } as unknown as MediaSourceDB;

  // proxyArtwork off - the default, and the configuration that used to leak
  const featureFlagService = {
    get: vi.fn().mockReturnValue(false),
  } as unknown as FeatureFlagService;

  return new ArtworkService(
    {} as ImageCache,
    programDB,
    {} as DrizzleDBAccess,
    mediaSourceDB,
    featureFlagService,
  );
}

describe('ArtworkService credential handling', () => {
  test.each([
    ['plex', 'X-Plex-Token'],
    ['jellyfin', 'X-Emby-Token'],
    ['emby', 'X-Emby-Token'],
  ] as const)(
    'keeps the %s access token out of the URL and in a request header',
    async (sourceType, headerName) => {
      const result = await makeStoredArtworkService(sourceType).resolveArtwork(
        'program-1',
        'program',
        'poster',
      );

      expect(result.kind).toBe('url');
      if (result.kind !== 'url') return;

      expect(result.url).not.toContain(ACCESS_TOKEN);
      expect(result.headers?.[headerName]).toBe(ACCESS_TOKEN);
    },
  );

  test('does not attach credentials for a local media source', async () => {
    const result = await makeStoredArtworkService('local').resolveArtwork(
      'program-1',
      'program',
      'poster',
    );

    expect(result.kind).toBe('url');
    if (result.kind !== 'url') return;

    expect(result.url).not.toContain(ACCESS_TOKEN);
    expect(result.headers).toEqual({});
  });
});

describe('ArtworkService serveArtwork', () => {
  // Proxied requests would otherwise hit the network and can outlast the
  // test timeout on CI.
  beforeEach(() => {
    vi.spyOn(axios, 'request').mockRejectedValue(new Error('no network'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('never redirects a credentialed URL, even with proxyArtwork disabled', async () => {
    const redirect = vi.fn();
    const reply = {
      redirect,
      status: vi.fn().mockReturnThis(),
      headers: vi.fn().mockReturnThis(),
      send: vi.fn().mockReturnThis(),
    } as unknown as FastifyReply;

    await makeStoredArtworkService('plex').serveArtwork(
      {
        kind: 'url',
        url: SOURCE_PATH,
        headers: { 'X-Plex-Token': ACCESS_TOKEN },
      },
      reply,
    );

    // A redirect would put the token in the Location header, readable by any
    // unauthenticated caller. See GHSA-h3r4-r2f2-qf59 against ErsatzTV.
    expect(redirect).not.toHaveBeenCalled();
  });

  test('still redirects a credential-free URL when proxyArtwork is disabled', async () => {
    const redirect = vi.fn();
    const reply = { redirect } as unknown as FastifyReply;

    await makeStoredArtworkService('local').serveArtwork(
      { kind: 'url', url: SOURCE_PATH, headers: {} },
      reply,
    );

    expect(redirect).toHaveBeenCalledWith(SOURCE_PATH);
  });

  test('never redirects a URL derived from a credentialed source', async () => {
    const redirect = vi.fn();
    const reply = {
      redirect,
      status: vi.fn().mockReturnThis(),
      headers: vi.fn().mockReturnThis(),
      send: vi.fn().mockReturnThis(),
    } as unknown as FastifyReply;

    const service = makeService({
      program: {
        artwork: [],
        type: 'movie',
        mediaSourceId,
        externalKey: 'abc123',
        sourceType: 'plex',
      },
      mediaSource: {
        uri: 'http://plex.local:32400',
        type: 'plex',
        accessToken: 'plex-token',
      },
    });

    const result = await service.resolveArtwork(v4(), 'program', 'poster');
    await service.serveArtwork(result, reply);

    // Derived results are credentialed too, so they must not be redirected
    // either.
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe('ArtworkService with a stale stored Plex address', () => {
  // Real data: artwork scanned while Plex was reached through its relay name
  // (10-0-1-10.<hash>.plex.direct). That hash changes when Plex reissues its
  // certificate, after which every stored address of that form fails the TLS
  // check (468 artwork requests returned 502 for exactly this reason).
  const STALE = 'https://10-0-1-10.a01adc2a10d448e587397d2d568ee0b3.plex.direct:32400';

  const artwork = (sourcePath: string, artworkType: 'poster' | 'banner' = 'poster') =>
    ({ uuid: v4(), sourcePath, artworkType, cachePath: null }) as unknown as Artwork;

  const serve = (
    sourcePath: string,
    mediaSource: { uri: string; type: string; accessToken: string },
    withSource = true,
  ) =>
    makeService({
      program: { artwork: [artwork(sourcePath)], type: 'episode', mediaSourceId: withSource ? mediaSourceId : null },
      mediaSource,
    }).resolveArtwork(v4(), 'program', 'poster');

  const plex = { uri: 'http://10.0.1.10:32400', type: 'plex', accessToken: 'plex-token' };

  test('re-bases a stale plex.direct address onto the media source\'s current one', async () => {
    const result = await serve(`${STALE}/library/metadata/95475/thumb/1779233674`, plex);

    expect(result.kind).toBe('url');
    if (result.kind !== 'url') return;
    expect(result.url).toBe('http://10.0.1.10:32400/library/metadata/95475/thumb/1779233674');
    // Still authenticated the same way: token as a header, never in the URL.
    expect(result.headers).toEqual({ 'X-Plex-Token': 'plex-token' });
    expect(result.url).not.toContain('plex-token');
  });

  test('keeps the query string', async () => {
    const result = await serve(`${STALE}/photo/:/transcode?width=300&height=450&url=%2Flibrary%2Fmetadata%2F1%2Fthumb`, plex);

    expect(result.kind === 'url' && result.url).toBe(
      'http://10.0.1.10:32400/photo/:/transcode?width=300&height=450&url=%2Flibrary%2Fmetadata%2F1%2Fthumb',
    );
  });

  test('uses the https scheme and port of the current address when that is what it is', async () => {
    const result = await serve(`${STALE}/library/metadata/1/art/2`, { ...plex, uri: 'https://plex.example.org:443' });

    expect(result.kind === 'url' && result.url).toBe('https://plex.example.org/library/metadata/1/art/2');
  });

  test('leaves an address alone when it already matches the media source', async () => {
    const same = 'http://10.0.1.10:32400/library/metadata/9/thumb/1';
    const result = await serve(same, plex);

    expect(result.kind === 'url' && result.url).toBe(same);
  });

  test('leaves a third-party image host alone: only Plex relay names go stale this way', async () => {
    const tmdb = 'https://image.tmdb.org/t/p/original/abc.jpg';
    const result = await serve(tmdb, plex);

    expect(result.kind === 'url' && result.url).toBe(tmdb);
  });

  test('leaves a plain Plex address on another host alone', async () => {
    const other = 'http://192.168.1.50:32400/library/metadata/9/thumb/1';
    const result = await serve(other, plex);

    expect(result.kind === 'url' && result.url).toBe(other);
  });

  test('does not touch a Jellyfin or Emby source', async () => {
    const stored = `${STALE}/Items/9/Images/Primary`;
    const result = await serve(stored, { uri: 'http://jf.local:8096', type: 'jellyfin', accessToken: 'jf-token' });

    expect(result.kind === 'url' && result.url).toBe(stored);
  });

  test('does not touch artwork with no media source (credits)', async () => {
    const result = await serve(`${STALE}/library/metadata/1/thumb`, plex, false);

    expect(result.kind === 'url' && result.url).toBe(`${STALE}/library/metadata/1/thumb`);
  });
});
