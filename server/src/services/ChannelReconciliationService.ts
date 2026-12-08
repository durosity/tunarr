/**
 * Fixes channel lineup entries that point at a Program row Tunarr has
 * flagged `state = 'missing'` -- typically because the underlying Plex
 * (or Jellyfin/Emby) item was re-matched or re-added under a new internal
 * id, even though the actual media is still there and still plays fine
 * directly in the source library.
 *
 * Two-tier matching, since not everything has the same cross-reference
 * data available:
 *
 * 1. Cross-reference id match (tmdb/imdb/tvdb): works for properly-matched
 *    TV/movie content, since these ids are tied to the real-world
 *    show/episode rather than to Plex's own internal numbering, so they
 *    survive a re-match untouched.
 * 2. File path fallback: for content Plex's "personal media" / unmatched
 *    agent handles (home-ripped videos, covers, anything without a real
 *    tmdb/imdb/tvdb id) -- these never had a cross-reference id to begin
 *    with, so the only stable thing linking the old and new catalog
 *    entries is that the file on disk hasn't moved. Matched on the
 *    filename alone (not the full path): confirmed against real data that
 *    even an unrelated folder rename (a stray typo fixed in a parent
 *    directory name) changes the full path while the file itself didn't
 *    move. The path data itself lives on program_external_id's
 *    direct_file_path/external_file_path columns, NOT on program.filePath
 *    -- that column is never populated for Plex-sourced content, confirmed
 *    directly against a live database; relying on it meant this fallback
 *    could never actually match anything.
 *
 * Scoped to channels with a hand-edited (non-schedule) lineup for now --
 * see the module-level note in sync_engine design discussion: a
 * time/random schedule regenerates `items` from its slot definitions, so
 * patching a stale id directly in `items` would just get overwritten on
 * the next regen. Schedule-driven channels are reported as unsupported
 * rather than silently skipped or (worse) corrupted.
 */
import { inject, injectable } from 'inversify';
import { sql, type ExpressionBuilder, type Kysely } from 'kysely';
import { isNil } from 'lodash-es';
import type { DB } from '../db/schema/db.ts';
import { KEYS } from '../types/inject.ts';
import type { ChannelDB } from '../db/ChannelDB.ts';
import { isContentItem, type LineupItem } from '../db/derived_types/Lineup.ts';
import { LoggerFactory } from '../util/logging/LoggerFactory.ts';

// Matches program_external_id.sourceType values that are tied to the
// real-world show/episode rather than to the media source's own catalog
// numbering (compare 'plex' / 'plex-guid' / 'jellyfin' / 'emby', which
// are NOT used here because they're exactly what breaks on a re-match).
const STABLE_EXTERNAL_ID_SOURCE_TYPES = ['tmdb', 'imdb', 'tvdb'] as const;

export interface ReconciledItem {
  programId: string;
  title: string;
  replacedWithId: string;
  matchedVia: 'external_id' | 'file_path';
}

export interface UnresolvedItem {
  programId: string;
  title: string;
  reason: string;
}

export interface ReconciliationResult {
  channelId: string;
  skipped?: string;
  replaced: ReconciledItem[];
  unresolved: UnresolvedItem[];
  duplicatesRemoved: number;
}

/** Plex's own stream path: the same for every file, so it identifies none. */
const PLEX_STREAM_PATH = /^\/library\/parts\//;

function isRealFilePath(path: string): boolean {
  return path.length > 0 && !PLEX_STREAM_PATH.test(path);
}

/** Excludes Plex stream paths from a comparison on externalFilePath. */
const isRealFilePathSql = (eb: ExpressionBuilder<DB, 'programExternalId' | 'program'>) =>
  eb('programExternalId.externalFilePath', 'not like', '/library/parts/%');

/** Makes a file name safe to use inside a LIKE pattern. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

@injectable()
export class ChannelReconciliationService {
  #logger = LoggerFactory.child({ className: this.constructor.name });

  constructor(
    @inject(KEYS.Database) private db: Kysely<DB>,
    @inject(KEYS.ChannelDB) private channelDB: ChannelDB,
  ) {}

  async reconcileChannel(channelId: string): Promise<ReconciliationResult> {
    const loaded = await this.channelDB.loadChannelAndLineup(channelId);
    if (isNil(loaded)) {
      throw new Error(`Channel not found: ${channelId}`);
    }
    const { lineup } = loaded;

    if (!isNil(lineup.schedule)) {
      return {
        channelId,
        skipped:
          'This channel uses a time/random schedule rather than a hand-edited list. ' +
          'Reconciling missing items on schedule-driven channels is not supported yet ' +
          '-- the schedule regenerates the lineup from its slot definitions, which ' +
          'would undo a direct id swap on the next regeneration.',
        replaced: [],
        unresolved: [],
        duplicatesRemoved: 0,
      };
    }

    const contentItems = lineup.items.filter(isContentItem);
    const distinctProgramIds = [...new Set(contentItems.map((i) => i.id))];

    if (distinctProgramIds.length === 0) {
      return {
        channelId,
        replaced: [],
        unresolved: [],
        duplicatesRemoved: 0,
      };
    }

    const programs = await this.db
      .selectFrom('program')
      .select(['uuid', 'title', 'state'])
      .where('uuid', 'in', distinctProgramIds)
      .execute();
    const programsById = new Map(programs.map((p) => [p.uuid, p]));

    const missingProgramIds = programs
      .filter((p) => p.state === 'missing')
      .map((p) => p.uuid);

    const replacementMap = new Map<string, string>(); // old uuid -> new uuid
    const replaced: ReconciledItem[] = [];
    const unresolved: UnresolvedItem[] = [];

    for (const programId of missingProgramIds) {
      const program = programsById.get(programId)!;
      const candidate = await this.findReplacement(programId);
      if (candidate) {
        replacementMap.set(programId, candidate.uuid);
        replaced.push({
          programId,
          title: program.title,
          replacedWithId: candidate.uuid,
          matchedVia: candidate.matchedVia,
        });
      } else {
        unresolved.push({
          programId,
          title: program.title,
          reason:
            'No current library item shares a tmdb/imdb/tvdb id with this one, ' +
            'and no other item has the same file path. Likely genuinely removed, ' +
            'or needs re-adding by hand from the library picker.',
        });
      }
    }

    // Apply the id swap, then dedupe: if both the old (now-replaced) id and
    // the new id already independently existed in the lineup, swapping
    // would otherwise create a second entry for the same program.
    const swappedItems: LineupItem[] = lineup.items.map((item) => {
      if (isContentItem(item) && replacementMap.has(item.id)) {
        return { ...item, id: replacementMap.get(item.id)! };
      }
      return item;
    });

    const seenIds = new Set<string>();
    let duplicatesRemoved = 0;
    const dedupedItems = swappedItems.filter((item) => {
      if (!isContentItem(item)) {
        return true;
      }
      if (seenIds.has(item.id)) {
        duplicatesRemoved++;
        return false;
      }
      seenIds.add(item.id);
      return true;
    });

    if (replaced.length > 0 || duplicatesRemoved > 0) {
      await this.channelDB.saveLineup(channelId, {
        ...lineup,
        items: dedupedItems,
      });
      this.#logger.info(
        `Reconciled channel ${channelId}: replaced ${replaced.length} missing item(s), ` +
          `removed ${duplicatesRemoved} resulting duplicate(s), ` +
          `${unresolved.length} item(s) left unresolved.`,
      );
    }

    // Which programs belong to a channel is recorded apart from its lineup,
    // and the guide and player read that record. Saving the lineup alone left
    // every replacement program unlinked, so it dropped out of the guide.
    // Done on every run, not only when something was swapped, so Sync also
    // repairs a channel whose records had already fallen out of step. It
    // unlinks programs the lineup no longer holds, too.
    await this.channelDB.setChannelPrograms(channelId, dedupedItems);

    return { channelId, replaced, unresolved, duplicatesRemoved };
  }

  private async findReplacement(
    missingProgramId: string,
  ): Promise<{ uuid: string; matchedVia: 'external_id' | 'file_path' } | null> {
    const externalIds = await this.db
      .selectFrom('programExternalId')
      .select([
        'sourceType',
        'externalKey',
        'externalSourceId',
        'directFilePath',
        'externalFilePath',
      ])
      .where('programUuid', '=', missingProgramId)
      .execute();

    for (const extId of externalIds.filter((e) =>
      (STABLE_EXTERNAL_ID_SOURCE_TYPES as readonly string[]).includes(
        e.sourceType,
      ),
    )) {
      let query = this.db
        .selectFrom('programExternalId')
        .innerJoin('program', 'program.uuid', 'programExternalId.programUuid')
        .select('program.uuid as uuid')
        .where('programExternalId.sourceType', '=', extId.sourceType)
        .where('programExternalId.externalKey', '=', extId.externalKey)
        .where('program.uuid', '!=', missingProgramId)
        .where('program.state', '=', 'ok');
      if (!isNil(extId.externalSourceId)) {
        query = query.where(
          'programExternalId.externalSourceId',
          '=',
          extId.externalSourceId,
        );
      }
      const match = await query.executeTakeFirst();
      if (match) {
        return { uuid: match.uuid, matchedVia: 'external_id' };
      }
    }

    // The path columns live on program_external_id, not program.filePath --
    // that column is never populated for Plex-sourced content. Match on
    // the filename alone: a parent folder rename (seen on real data -- a
    // typo fixed in a show's directory name) changes the full path while
    // the file itself hasn't moved.
    //
    // Only real file paths count. Plex's stream path
    // ('/library/parts/<id>/<ts>/file.mkv') is the same for every file, so
    // matching on it would pair a missing program with an unrelated one.
    const filePaths = [
      ...new Set(
        externalIds
          .flatMap((e) => [e.directFilePath, e.externalFilePath])
          .filter((p): p is string => !isNil(p) && isRealFilePath(p)),
      ),
    ];

    for (const path of filePaths) {
      const basename = path.split('/').pop();
      if (!basename) {
        continue;
      }
      // The whole file name, not just its ending: 'Song.mp4' must not match
      // 'Remix - Song.mp4'. And '%' and '_' in a name are not wildcards.
      const endsWithName = `%/${escapeLike(basename)}`;
      const match = await this.db
        .selectFrom('programExternalId')
        .innerJoin('program', 'program.uuid', 'programExternalId.programUuid')
        .select('program.uuid as uuid')
        .where('program.uuid', '!=', missingProgramId)
        .where('program.state', '=', 'ok')
        .where((eb) =>
          eb.or([
            eb('programExternalId.directFilePath', '=', basename),
            sql<boolean>`${sql.ref('programExternalId.directFilePath')} like ${endsWithName} escape '\\'`,
            eb.and([
              isRealFilePathSql(eb),
              eb.or([
                eb('programExternalId.externalFilePath', '=', basename),
                sql<boolean>`${sql.ref('programExternalId.externalFilePath')} like ${endsWithName} escape '\\'`,
              ]),
            ]),
          ]),
        )
        .executeTakeFirst();
      if (match) {
        return { uuid: match.uuid, matchedVia: 'file_path' };
      }
    }

    return null;
  }
}
