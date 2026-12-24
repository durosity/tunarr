import { changeChannelMirrorSourceMutation } from '@/generated/@tanstack/react-query.gen.ts';
import { getApiErrorMessage } from '@/helpers/apiError.ts';
import { invalidateTaggedQueries } from '@/helpers/queryUtil.ts';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useSnackbar } from 'notistack';

/**
 * Points a mirror at a different channel. It then plays that channel's current
 * content in a fresh shuffle of its own, and keeps following it.
 */
export const useChangeMirrorSource = () => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();
  const router = useRouter();

  const mutation = useMutation({
    ...changeChannelMirrorSourceMutation(),
    onSuccess: () => {
      snackbar.enqueueSnackbar({
        variant: 'success',
        message: t`Now following the new channel, freshly shuffled.`,
      });
      queryClient
        .invalidateQueries({ predicate: invalidateTaggedQueries('Channels') })
        .catch(console.error);
      router.invalidate().catch(console.error);
    },
    onError: (err) => {
      console.error(err);
      snackbar.enqueueSnackbar({
        variant: 'error',
        message:
          getApiErrorMessage(err) ??
          t`Couldn't change the source. Check the server logs for details.`,
      });
    },
  });

  return {
    changeSource: (channelId: string, sourceChannelId: string) =>
      mutation.mutateAsync({
        path: { id: channelId },
        body: { sourceChannelId },
      }),
    isChanging: mutation.isPending,
  };
};
