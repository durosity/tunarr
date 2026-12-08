import type { Logger } from '../util/logging/LoggerFactory.ts';

/**
 * Derives the remote artwork URL for an item from its media source.
 *
 * Shared by `ArtworkService`, which derives on demand when an item has no
 * stored artwork row, and `BackfillProgramArtworkFixer`, which persists the
 * same paths ahead of time. The two must agree or a backfilled item would
 * resolve differently from one that has not been reached yet.
 */
export function buildArtworkSourcePath(
  mediaSourceUri: string,
  externalKey: string,
  sourceType: string,
  logger?: Logger,
): string | undefined {
  try {
    switch (sourceType) {
      case 'plex':
        return new URL(`/library/metadata/${externalKey}/thumb`, mediaSourceUri)
          .href;
      case 'jellyfin':
      case 'emby':
        return new URL(`/Items/${externalKey}/Images/Primary`, mediaSourceUri)
          .href;
      default:
        return undefined;
    }
  } catch {
    logger?.warn(
      'Failed to construct artwork URL for source type %s, key %s, uri %s',
      sourceType,
      externalKey,
      mediaSourceUri,
    );
    return undefined;
  }
}

/** Plex's relay names, e.g. 10-0-1-10.<hash>.plex.direct. */
const PLEX_DIRECT_HOST = /\.plex\.direct$/i;

/**
 * A stored artwork URL for a Plex item, pointed at the media source's current
 * address.
 *
 * Artwork rows store the full URL Plex's own API returned at scan time, which
 * used the address the server was reached on then. When that was Plex's relay
 * name (`10-0-1-10.<hash>.plex.direct`) it goes stale: the hash is part of the
 * server's certificate and changes when Plex reissues it, after which fetching
 * the stored URL fails the TLS check. (Seen on real data: every artwork
 * request for older TV shows returned 502 while newer items worked.)
 *
 * Only a Plex relay name is rewritten, and only to the media source's own
 * address. Anything else, such as a third-party image host, is left as it is,
 * because it was never the media source's address to begin with.
 */
export function rebaseStalePlexUrl(
  stored: URL,
  mediaSourceUri: string,
  mediaSourceType: string,
): URL {
  if (mediaSourceType !== 'plex' || !PLEX_DIRECT_HOST.test(stored.hostname)) {
    return stored;
  }

  let current: URL;
  try {
    current = new URL(mediaSourceUri);
  } catch {
    return stored;
  }
  if (current.origin === stored.origin) {
    return stored;
  }

  return new URL(`${stored.pathname}${stored.search}`, current.origin);
}
