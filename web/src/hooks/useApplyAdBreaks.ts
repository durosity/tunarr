import { postApiChannelsByIdApplyAdBreaksMutation } from '@/generated/@tanstack/react-query.gen.ts';
import { invalidateTaggedQueries } from '@/helpers/queryUtil.ts';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useSnackbar } from 'notistack';

/**
 * Rebuilds a channel's ad breaks in one pass, from its adBreakConfig and the
 * current state of its lineup: strips any breaks it inserted on a previous
 * run, then re-inserts them fresh from the current content. See
 * AdBreakApplicationService for the insertion rules.
 */
export const useApplyAdBreaks = () => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();

  const mutation = useMutation({
    ...postApiChannelsByIdApplyAdBreaksMutation(),
    onSuccess: (data) => {
      if (data.skipped) {
        snackbar.enqueueSnackbar({
          variant: 'info',
          message: data.skipped,
        });
        return;
      }

      if (!data.breaksInserted || data.breaksInserted === 0) {
        snackbar.enqueueSnackbar({
          variant: 'info',
          message: t`No breaks were inserted -- check the ad break settings and filler list for this channel.`,
        });
      } else {
        snackbar.enqueueSnackbar({
          variant: 'success',
          message: t`Inserted ${data.breaksInserted} break(s) with ${data.adsInserted} ad(s) total.`,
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
        message: t`Couldn't apply ad breaks to this channel. Check the server logs for details.`,
      });
    },
  });

  return {
    applyAdBreaks: (channelId: string) =>
      mutation.mutate({ path: { id: channelId } }),
    isApplying: mutation.isPending,
  };
};
