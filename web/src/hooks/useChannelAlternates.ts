import {
  createChannelAlternateMutation,
  deleteChannelAlternateMutation,
  getChannelAlternatesOptions,
  updateChannelAlternateMutation,
} from '@/generated/@tanstack/react-query.gen.ts';
import type {
  CreateChannelAlternateData,
  UpdateChannelAlternateData,
} from '@/generated/types.gen.ts';
import { getApiErrorMessage } from '@/helpers/apiError.ts';
import { invalidateTaggedQueries } from '@/helpers/queryUtil.ts';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useSnackbar } from 'notistack';
import { setCurrentChannel } from '../store/channelEditor/actions.ts';
import useStore from '../store/index.ts';
import { channelQuery } from './useChannels.ts';

export type NewAlternate = CreateChannelAlternateData['body'];
export type AlternateChanges = NonNullable<UpdateChannelAlternateData['body']>;

/**
 * A channel's alternate programming (Christmas, Easter...) and which one, if
 * any, the channel is showing now.
 */
export const useChannelAlternates = (channelId: string, enabled = true) =>
  useQuery({
    ...getChannelAlternatesOptions({ path: { id: channelId } }),
    enabled: enabled && channelId.length > 0,
    staleTime: 5_000,
  });

/** Adding, changing and deleting a channel's alternates. */
export const useChannelAlternateActions = (channelId: string) => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();
  const router = useRouter();

  // Changing an alternate can change what the channel itself shows (its
  // name, its programming), so every channel query is refreshed too, and the
  // page's own loaded data (the breadcrumb takes the channel's name from it).
  const refresh = () => {
    queryClient
      .invalidateQueries({ predicate: invalidateTaggedQueries('Channels') })
      .catch(console.error);
    router.invalidate().catch(console.error);
    // The breadcrumb takes the channel's name from the editor's own copy of
    // the channel, which is set once when the page loads and deliberately not
    // overwritten after that (it would clobber edits in progress). Refresh
    // that copy, but only if it is this channel's.
    queryClient
      .fetchQuery({ ...channelQuery(channelId), staleTime: 0 })
      .then((fresh) => {
        if (useStore.getState().channelEditor.currentEntity?.id === channelId) {
          setCurrentChannel(fresh);
        }
      })
      .catch(console.error);
  };

  const onError = (err: unknown) => {
    console.error(err);
    snackbar.enqueueSnackbar({
      variant: 'error',
      message:
        getApiErrorMessage(err) ??
        t`That didn't work. Check the server logs for details.`,
    });
  };

  const create = useMutation({
    ...createChannelAlternateMutation(),
    onSuccess: refresh,
    onError,
  });
  const update = useMutation({
    ...updateChannelAlternateMutation(),
    onSuccess: refresh,
    onError,
  });
  const remove = useMutation({
    ...deleteChannelAlternateMutation(),
    onSuccess: refresh,
    onError,
  });

  return {
    create: (body: NewAlternate) =>
      create.mutateAsync({ path: { id: channelId }, body }),
    update: (alternateId: string, body: AlternateChanges) =>
      update.mutateAsync({ path: { id: channelId, alternateId }, body }),
    remove: (alternateId: string) =>
      remove.mutateAsync({ path: { id: channelId, alternateId } }),
    isBusy: create.isPending || update.isPending || remove.isPending,
  };
};
