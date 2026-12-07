import { postApiChannelsByIdReshuffleMutation } from '@/generated/@tanstack/react-query.gen.ts';
import { invalidateTaggedQueries } from '@/helpers/queryUtil.ts';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useSnackbar } from 'notistack';

/**
 * Gives a mirror channel a fresh shuffle of its source's current content. A
 * mirror already reshuffles on its own whenever its source's content
 * changes; this is for when you just want a different order now.
 */
export const useReshuffleMirror = () => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();

  const mutation = useMutation({
    ...postApiChannelsByIdReshuffleMutation(),
    onSuccess: () => {
      snackbar.enqueueSnackbar({
        variant: 'success',
        message: t`Reshuffled this channel.`,
      });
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
        message: t`Couldn't reshuffle this channel. Check the server logs for details.`,
      });
    },
  });

  return {
    reshuffle: (channelId: string) =>
      mutation.mutate({ path: { id: channelId } }),
    isReshuffling: mutation.isPending,
  };
};
