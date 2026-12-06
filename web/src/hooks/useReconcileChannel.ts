import { postApiChannelsByIdReconcileMutation } from '@/generated/@tanstack/react-query.gen.ts';
import { invalidateTaggedQueries } from '@/helpers/queryUtil.ts';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useSnackbar } from 'notistack';

/**
 * Fixes a channel's lineup in one pass: re-matches anything Tunarr has
 * flagged `missing` (typically a Plex/Jellyfin/Emby re-match that broke the
 * old reference) against the current library, and drops any duplicate
 * program ids left over from re-adding a folder that was already in the
 * channel. See ChannelReconciliationService for the matching rules.
 */
export const useReconcileChannel = () => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();

  const mutation = useMutation({
    ...postApiChannelsByIdReconcileMutation(),
    onSuccess: (data) => {
      if (data.skipped) {
        snackbar.enqueueSnackbar({
          variant: 'info',
          message: data.skipped,
        });
        return;
      }

      const parts: string[] = [];
      if (data.replaced.length > 0) {
        parts.push(t`fixed ${data.replaced.length} missing item(s)`);
      }
      if (data.duplicatesRemoved > 0) {
        parts.push(t`removed ${data.duplicatesRemoved} duplicate(s)`);
      }
      if (data.unresolved.length > 0) {
        parts.push(t`${data.unresolved.length} item(s) need re-adding by hand`);
      }

      if (parts.length === 0) {
        snackbar.enqueueSnackbar({
          variant: 'success',
          message: t`Nothing to fix -- this channel's lineup is already clean.`,
        });
      } else {
        snackbar.enqueueSnackbar({
          variant: data.unresolved.length > 0 ? 'warning' : 'success',
          message: t`Sync complete: ${parts.join(', ')}.`,
        });
      }

      queryClient
        .invalidateQueries({
          predicate: invalidateTaggedQueries('Channels'),
        })
        .catch(console.error);
    },
    onError: (err) => {
      console.error(err);
      snackbar.enqueueSnackbar({
        variant: 'error',
        message: t`Couldn't sync this channel. Check the server logs for details.`,
      });
    },
  });

  return {
    reconcile: (channelId: string) =>
      mutation.mutate({ path: { id: channelId } }),
    isSyncing: mutation.isPending,
  };
};
