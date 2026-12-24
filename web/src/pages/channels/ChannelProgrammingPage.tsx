import Breadcrumbs from '@/components/Breadcrumbs.tsx';
import { ChannelOptionsButton } from '@/components/channels/ChannelOptionsButton.tsx';
import { useChannelAndProgramming } from '@/hooks/useChannelLineup.ts';
import { Route } from '@/routes/channels_/$channelId/programming/index.tsx';
import { DeleteConfirmationDialog } from '@/components/DeleteConfirmationDialog.tsx';
import { getApiErrorMessage } from '@/helpers/apiError.ts';
import { useDeleteChannelSchedule } from '@/hooks/useDeleteChannelSchedule.ts';
import { useReconcileChannel } from '@/hooks/useReconcileChannel.ts';
import { useApplyAdBreaks } from '@/hooks/useApplyAdBreaks.ts';
import { useChannels } from '@/hooks/useChannels.ts';
import { ChannelAlternateBanner } from '@/components/channel_config/ChannelAlternateBanner.tsx';
import { ChangeMirrorSourceDialog } from '@/components/channel_config/ChangeMirrorSourceDialog.tsx';
import { useChangeMirrorSource } from '@/hooks/useChangeMirrorSource.ts';
import { useChannelAlternates } from '@/hooks/useChannelAlternates.ts';
import { useRebuildMusicChannel } from '@/hooks/useMusicVideoMetadata.ts';
import { useReshuffleMirror } from '@/hooks/useReshuffleMirror.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { Alert, Box, Button, Paper, Stack, Typography } from '@mui/material';
import { useSnackbar } from 'notistack';
import { useEffect, useState } from 'react';
import { RouterLink } from '../../components/base/RouterLink.tsx';
import { ChannelProgrammingConfig } from '../../components/channel_config/ChannelProgrammingConfig.tsx';
import UnsavedNavigationAlert from '../../components/settings/UnsavedNavigationAlert.tsx';
import { resetLineup } from '../../store/channelEditor/actions.ts';
import { useChannelEditor } from '../../store/selectors.ts';
import { channelDisplayName } from '@tunarr/shared/util';

export default function ChannelProgrammingPage() {
  const { channelId } = Route.useParams();
  const {
    data: { channel },
  } = useChannelAndProgramming(channelId);

  const {
    schedule,
    dirty: { programs: programsDirty },
  } = useChannelEditor();
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const { reconcile, isSyncing } = useReconcileChannel();
  const { applyAdBreaks, isApplying } = useApplyAdBreaks();
  const { reshuffle, isReshuffling } = useReshuffleMirror();
  const { data: allChannels } = useChannels();
  const { rebuild, isRebuilding } = useRebuildMusicChannel();
  // While an alternate is on the channel, its programming is that alternate's.
  const { data: alternates } = useChannelAlternates(channelId, !channel.alternateOfChannelId);
  const isShowingAlternate = !!alternates?.showing;
  const isMirror = !!channel.mirrorOfChannelId;
  const isRuleChannel = !!channel.musicRule;
  // Both kinds have a lineup that is computed, not chosen by hand.
  const isManaged = isMirror || isRuleChannel || isShowingAlternate;
  const { changeSource, isChanging } = useChangeMirrorSource();
  const [changingSource, setChangingSource] = useState(false);
  const mirrorSource = channel.mirrorOfChannelId
    ? allChannels.find((c) => c.id === channel.mirrorOfChannelId)
    : undefined;
  const [confirmRemoveSchedule, setConfirmRemoveSchedule] = useState(false);
  const deleteSchedule = useDeleteChannelSchedule({
    onSuccess: () => {
      snackbar.enqueueSnackbar(t`Schedule removed`, { variant: 'success' });
    },
    onError: (error) => {
      const message = getApiErrorMessage(error) ?? error.message;
      snackbar.enqueueSnackbar(t`Error removing schedule. ${message}`, {
        variant: 'error',
      });
    },
  });

  // Force this page to load at the top
  // Fixes issue where some browsers maintain previous page scroll position
  // To do: find better solution
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  return (
    <div>
      <Breadcrumbs />
      <Stack direction="row" sx={{ mb: 2 }} alignItems="center">
        <Typography variant="h4" sx={{ flex: 1 }}>
          {channelDisplayName(channel)}
        </Typography>
        <Box>
          {isShowingAlternate ? null : isRuleChannel ? (
            <>
              <Button
                variant="outlined"
                size="small"
                sx={{ mr: 1 }}
                loading={isRebuilding}
                onClick={() => rebuild(channel.id)}
              >
                <Trans>Rebuild</Trans>
              </Button>
              <Button
                variant="outlined"
                size="small"
                sx={{ mr: 1 }}
                loading={isRebuilding}
                onClick={() => rebuild(channel.id, true)}
              >
                <Trans>Reshuffle</Trans>
              </Button>
            </>
          ) : isMirror ? (
            <Button
              variant="outlined"
              size="small"
              sx={{ mr: 1 }}
              loading={isReshuffling}
              onClick={() => reshuffle(channel.id)}
            >
              <Trans>Reshuffle</Trans>
            </Button>
          ) : (
            <Button
              variant="outlined"
              size="small"
              sx={{ mr: 1 }}
              loading={isSyncing}
              onClick={() => reconcile(channel.id)}
            >
              <Trans>Sync</Trans>
            </Button>
          )}
          {!isManaged && channel.adBreakConfig?.enabled && (
            <Button
              variant="outlined"
              size="small"
              sx={{ mr: 1 }}
              loading={isApplying}
              onClick={() => applyAdBreaks(channel.id)}
            >
              <Trans>Apply Ad Breaks</Trans>
            </Button>
          )}
          <ChannelOptionsButton
            channel={channel}
            hideItems={['programming', 'duplicate', 'delete']}
          />
        </Box>
      </Stack>
      <ChannelAlternateBanner channel={channel} />
      <ChangeMirrorSourceDialog
        open={changingSource}
        onClose={() => setChangingSource(false)}
        currentSourceId={channel.mirrorOfChannelId}
        choices={allChannels
          .filter((c) => c.id !== channel.id && !c.mirrorOfChannelId)
          .map((c) => ({
            id: c.id,
            name: channelDisplayName(c),
            number: c.number,
          }))}
        onSubmit={(sourceChannelId) => changeSource(channel.id, sourceChannelId)}
      />
      {isRuleChannel && !isShowingAlternate && (
        <Alert
          sx={{ mb: 2 }}
          severity="info"
          component={Paper}
          elevation={1}
        >
          <Trans>
            This channel is built from a music rule (decades, genres and
            folders), so its programming can't be edited by hand. It updates
            itself as music videos are looked up or added. Change the rule on
            the channel's Music Rule tab. Rebuild applies the rule now, and
            Reshuffle also gives it a fresh order.
          </Trans>
        </Alert>
      )}
      {isMirror && !isShowingAlternate && (
        <Alert
          sx={{ mb: 2 }}
          severity="info"
          component={Paper}
          elevation={1}
          action={
            <Button
              size="small"
              color="inherit"
              disabled={isChanging}
              onClick={() => setChangingSource(true)}
            >
              <Trans>Change source</Trans>
            </Button>
          }
        >
          <Trans>
            This channel is a mirror of{' '}
            {mirrorSource ? (
              <RouterLink
                to="/channels/$channelId/programming"
                params={{ channelId: mirrorSource.id }}
              >
                {channelDisplayName(mirrorSource)}
              </RouterLink>
            ) : (
              'another channel'
            )}
            . It plays the same content in its own shuffled order, and updates
            itself whenever that channel changes, so its programming can't be
            edited here. Use Reshuffle for a fresh order.
          </Trans>
        </Alert>
      )}
      {schedule && (
        <Alert
          sx={{ mb: 2 }}
          severity="info"
          component={Paper}
          elevation={1}
          action={
            <Button
              color="inherit"
              size="small"
              disabled={deleteSchedule.isPending}
              onClick={() => setConfirmRemoveSchedule(true)}
            >
              <Trans>Remove schedule</Trans>
            </Button>
          }
        >
          <Trans>
            This channel is set up to use{' '}
            <RouterLink
              to={
                schedule.type === 'time'
                  ? '/channels/$channelId/programming/time-slot-editor'
                  : '/channels/$channelId/programming/slot-editor'
              }
              params={{ channelId }}
            >
              {schedule.type === 'time' ? 'Time ' : ' '}
              Slots
            </RouterLink>{' '}
            for programming. Any manual changes on this page will likely make
            this channel stop adhering to that schedule.
          </Trans>
        </Alert>
      )}
      <DeleteConfirmationDialog
        open={confirmRemoveSchedule}
        title={t`Remove schedule?`}
        body={t`This channel keeps its current programs but will no longer use its slot schedule. You can then edit the programs by hand on this page.`}
        onConfirm={() => deleteSchedule.mutate({ path: { id: channelId } })}
        onClose={() => setConfirmRemoveSchedule(false)}
      />
      {!isManaged && (
        <Paper sx={{ p: 2 }}>
          <ChannelProgrammingConfig />
          <UnsavedNavigationAlert
            isDirty={programsDirty}
            exceptTargetPaths={['/channels/$channelId/programming/add']}
            onProceed={() => resetLineup()}
          />
        </Paper>
      )}
    </div>
  );
}
