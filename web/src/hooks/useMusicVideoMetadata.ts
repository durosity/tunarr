import {
  deleteApiMusicVideosEnrichmentMutation,
  getApiMusicVideosEnrichmentOptions,
  getApiMusicVideosMetadataOptions,
  postApiChannelsByIdRebuildMutation,
  postApiMusicVideosEnrichmentMutation,
  putApiMusicVideosMetadataMutation,
} from '@/generated/@tanstack/react-query.gen.ts';
import { invalidateTaggedQueries } from '@/helpers/queryUtil.ts';
import { useLingui } from '@lingui/react/macro';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useSnackbar } from 'notistack';

export interface MusicFolders {
  pathIncludes?: string[];
  pathExcludes?: string[];
}

/**
 * How far the year/genre lookup for music videos has got, and what it has
 * found so far. Refreshes itself every few seconds while a lookup runs.
 */
export const useMusicVideoLookupReport = ({
  pathIncludes,
  pathExcludes,
}: MusicFolders) =>
  useQuery({
    ...getApiMusicVideosEnrichmentOptions({
      query: {
        pathIncludes: pathIncludes?.length ? pathIncludes : undefined,
        pathExcludes: pathExcludes?.length ? pathExcludes : undefined,
      },
    }),
    refetchInterval: (query) =>
      query.state.data?.progress.running ? 4_000 : false,
  });

/** Starts and stops the lookup. */
export const useMusicVideoLookupControls = () => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();

  const refresh = () =>
    queryClient
      .invalidateQueries({ predicate: invalidateTaggedQueries('Music Videos') })
      .catch(console.error);

  const start = useMutation({
    ...postApiMusicVideosEnrichmentMutation(),
    onSuccess: (result) => {
      snackbar.enqueueSnackbar({
        variant: 'info',
        message: result.started
          ? t`Looking up ${result.total} music videos in the background.`
          : t`A lookup is already running.`,
      });
      return refresh();
    },
    onError: (err) => {
      console.error(err);
      snackbar.enqueueSnackbar({
        variant: 'error',
        message: t`Couldn't start the lookup. Check the server logs for details.`,
      });
    },
  });

  const stop = useMutation({
    ...deleteApiMusicVideosEnrichmentMutation(),
    onSuccess: () => refresh(),
  });

  return {
    start: (folders: MusicFolders & { retryUnmatched?: boolean }) =>
      start.mutate({ body: folders }),
    stop: () => stop.mutate({}),
    isStarting: start.isPending,
    isStopping: stop.isPending,
  };
};

/** Rebuilds a rule-based channel from its rule (and, optionally, reshuffles). */
export const useRebuildMusicChannel = () => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();

  const mutation = useMutation({
    ...postApiChannelsByIdRebuildMutation(),
    onSuccess: (result) => {
      snackbar.enqueueSnackbar({
        variant: result.matched === 0 ? 'warning' : 'success',
        message:
          result.note && !result.changed
            ? result.note
            : t`Rebuilt with ${result.matched} music videos.`,
      });
      queryClient
        .invalidateQueries({ predicate: invalidateTaggedQueries('Channels') })
        .catch(console.error);
    },
    onError: (err) => {
      console.error(err);
      snackbar.enqueueSnackbar({
        variant: 'error',
        message: t`Couldn't rebuild this channel. Check the server logs for details.`,
      });
    },
  });

  return {
    rebuild: (channelId: string, reshuffle = false) =>
      mutation.mutate({ path: { id: channelId }, body: { reshuffle } }),
    isRebuilding: mutation.isPending,
  };
};

export interface MusicVideoReviewQuery extends MusicFolders {
  search?: string;
  filter: 'unverified' | 'noyear' | 'attention' | 'overridden' | 'all';
  limit: number;
  offset: number;
}

/** Music videos with what was looked up for each, a page at a time. */
export const useMusicVideoReview = ({
  pathIncludes,
  pathExcludes,
  search,
  filter,
  limit,
  offset,
}: MusicVideoReviewQuery) =>
  useQuery({
    ...getApiMusicVideosMetadataOptions({
      query: {
        search: search || undefined,
        filter,
        limit,
        offset,
        pathIncludes: pathIncludes?.length ? pathIncludes : undefined,
        pathExcludes: pathExcludes?.length ? pathExcludes : undefined,
      },
    }),
    // Keep showing the last page while the next loads, so the list doesn't
    // flash empty every time a key is typed in the search box.
    placeholderData: keepPreviousData,
  });

/** Saves a correction made by hand to one video's year, genres or Christmas flag. */
export const useCorrectMusicVideo = () => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();

  const mutation = useMutation({
    ...putApiMusicVideosMetadataMutation(),
    onSuccess: () => {
      snackbar.enqueueSnackbar({ variant: 'success', message: t`Saved.` });
      // The lists change, and so do the rule channels built from them.
      return Promise.all([
        queryClient.invalidateQueries({
          predicate: invalidateTaggedQueries('Music Videos'),
        }),
        queryClient.invalidateQueries({
          predicate: invalidateTaggedQueries('Channels'),
        }),
      ]).catch(console.error);
    },
    onError: (err) => {
      console.error(err);
      snackbar.enqueueSnackbar({
        variant: 'error',
        message: t`Couldn't save that correction.`,
      });
    },
  });

  return {
    correct: (
      fileKey: string,
      patch: {
        overrideYear?: number | null;
        overrideGenres?: ('pop' | 'rock' | 'indie_alt' | 'electronic_dance' | 'country')[] | null;
        overrideChristmas?: boolean | null;
      },
    ) => mutation.mutate({ body: { fileKey, ...patch } }),
    isSaving: mutation.isPending,
  };
};
