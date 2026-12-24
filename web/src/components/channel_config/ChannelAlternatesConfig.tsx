import { DeleteConfirmationDialog } from '@/components/DeleteConfirmationDialog.tsx';
import { describeWindow, moveAlternate } from '@/helpers/alternates.ts';
import {
  useChannelAlternateActions,
  useChannelAlternates,
} from '@/hooks/useChannelAlternates.ts';
import { useChannels } from '@/hooks/useChannels.ts';
import {
  ArrowDownward,
  ArrowUpward,
  Delete as DeleteIcon,
} from '@mui/icons-material';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  FormControlLabel,
  IconButton,
  Paper,
  Stack,
  Switch,
  Tooltip,
  Typography,
} from '@mui/material';
import { Trans, useLingui } from '@lingui/react/macro';
import { useNavigate } from '@tanstack/react-router';
import { RouterButtonLink } from '../base/RouterButtonLink.tsx';
import { useState } from 'react';
import { AlternateDialog } from './AlternateDialog.tsx';
import { channelDisplayName } from '@tunarr/shared/util';

type Props = { channelId: string };

/**
 * Alternate programming: a complete set of programming (a list, a schedule, a
 * rule, a mirror...) that replaces this channel's own for part of the year,
 * such as Christmas, and gives it back afterwards.
 *
 * Each alternate is edited like any channel (its own Programming and
 * Properties pages), so it can be anything a channel can be.
 */
export function ChannelAlternatesConfig({ channelId }: Props) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const { data, isLoading, error } = useChannelAlternates(channelId);
  const actions = useChannelAlternateActions(channelId);
  const { data: channels } = useChannels();
  const [dialog, setDialog] = useState<
    { mode: 'add' } | { mode: 'edit'; id: string } | null
  >(null);
  const [toDelete, setToDelete] = useState<string | null>(null);

  const alternates = [...(data?.alternates ?? [])].sort(
    (a, b) => a.order - b.order,
  );
  const editing =
    dialog?.mode === 'edit'
      ? alternates.find((a) => a.id === dialog.id)
      : undefined;
  const deleting = alternates.find((a) => a.id === toDelete);

  // Anything an alternate could mirror: another ordinary channel that isn't
  // itself a mirror (a mirror of a mirror is refused).
  const mirrorChoices = (channels ?? [])
    .filter((c) => c.id !== channelId && !c.mirrorOfChannelId)
    .map((c) => ({ id: c.id, name: channelDisplayName(c), number: c.number }));

  // A copy can be taken of any ordinary channel, mirrors included (it holds
  // what the mirror holds now).
  const copyChoices = (channels ?? [])
    .filter((c) => c.id !== channelId)
    .map((c) => ({ id: c.id, name: channelDisplayName(c), number: c.number }));

  const move = async (id: string, direction: 'up' | 'down') => {
    for (const change of moveAlternate(alternates, id, direction)) {
      await actions.update(change.id, { order: change.order });
    }
  };

  if (isLoading) {
    return <CircularProgress size={24} />;
  }
  if (error) {
    return (
      <Alert severity="error">
        <Trans>Couldn't load this channel's alternates.</Trans>
      </Alert>
    );
  }

  return (
    <Stack spacing={2} sx={{ mt: 1 }}>
      <Typography color="text.secondary">
        <Trans>
          Alternate programming replaces this channel's own on certain dates
          every year, then gives it back: Christmas, Easter, a promotion. Each
          one is a full set of programming with its own dates, set up in the same
          way as any channel, and it can be anything a channel can be. The
          channel keeps its number and its own name, so Plex and your clients
          see the same channel, showing the alternate's name and programmes
          while it applies.
        </Trans>
      </Typography>

      {data?.showing && (
        <Alert severity="info">
          <Trans>
            Showing as "{data.showing.name}" in the guide, Plex and the playlist
            right now. This channel's own name and settings are unchanged, and
            its own programming comes back when the dates end.
          </Trans>
        </Alert>
      )}

      {alternates.length === 0 && (
        <Alert severity="info" variant="outlined">
          <Trans>No alternates yet.</Trans>
        </Alert>
      )}

      {alternates.map((alt, index) => (
        <Paper key={alt.id} variant="outlined" sx={{ p: 2 }}>
          <Stack
            direction={{ xs: 'column', md: 'row' }}
            spacing={2}
            sx={{ alignItems: { md: 'center' } }}
          >
            <Box sx={{ flex: 1 }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Typography variant="subtitle1">{alt.name}</Typography>
                {alt.active ? (
                  <Chip size="small" color="success" label={t`Showing now`} />
                ) : !alt.window.enabled ? (
                  <Chip size="small" label={t`Switched off`} />
                ) : (
                  <Chip size="small" variant="outlined" label={t`Not now`} />
                )}
              </Stack>
              <Typography variant="body2" color="text.secondary">
                {describeWindow(alt.window)}
              </Typography>
            </Box>

            <FormControlLabel
              label={t`On`}
              control={
                <Switch
                  checked={alt.window.enabled}
                  disabled={actions.isBusy}
                  onChange={(_, checked) =>
                    void actions.update(alt.id, {
                      window: { ...alt.window, enabled: checked },
                    })
                  }
                />
              }
            />

            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <RouterButtonLink
                type="button"
                size="small"
                variant="outlined"
                to="/channels/$channelId/programming"
                params={{ channelId: alt.id }}
              >
                <Trans>Edit programming</Trans>
              </RouterButtonLink>
              <RouterButtonLink
                type="button"
                size="small"
                variant="outlined"
                to="/channels/$channelId/edit"
                params={{ channelId: alt.id }}
              >
                <Trans>Properties</Trans>
              </RouterButtonLink>
              <Button
                type="button"
                size="small"
                onClick={() => setDialog({ mode: 'edit', id: alt.id })}
              >
                <Trans>Name and dates</Trans>
              </Button>
              <Tooltip title={t`Earlier wins when dates overlap`}>
                <span>
                  <IconButton
                    size="small"
                    aria-label={t`Move up`}
                    disabled={index === 0 || actions.isBusy}
                    onClick={() => void move(alt.id, 'up')}
                  >
                    <ArrowUpward fontSize="small" />
                  </IconButton>
                </span>
              </Tooltip>
              <Tooltip title={t`Later loses when dates overlap`}>
                <span>
                  <IconButton
                    size="small"
                    aria-label={t`Move down`}
                    disabled={index === alternates.length - 1 || actions.isBusy}
                    onClick={() => void move(alt.id, 'down')}
                  >
                    <ArrowDownward fontSize="small" />
                  </IconButton>
                </span>
              </Tooltip>
              <IconButton
                size="small"
                aria-label={t`Delete`}
                disabled={actions.isBusy}
                onClick={() => setToDelete(alt.id)}
              >
                <DeleteIcon fontSize="small" />
              </IconButton>
            </Stack>
          </Stack>
        </Paper>
      ))}

      <Box>
        <Button
          type="button"
          variant="contained"
          onClick={() => setDialog({ mode: 'add' })}
        >
          <Trans>Add alternate programming</Trans>
        </Button>
      </Box>

      <AlternateDialog
        open={dialog !== null}
        mode={dialog?.mode ?? 'add'}
        initial={
          editing ? { name: editing.name, window: editing.window } : undefined
        }
        mirrorChoices={mirrorChoices}
        copyChoices={copyChoices}
        canCopy={!data?.showing}
        onClose={() => setDialog(null)}
        onSubmit={async (values) => {
          if (dialog?.mode === 'edit') {
            return actions.update(dialog.id, {
              name: values.name,
              window: values.window,
            });
          }
          const created = await actions.create(values);
          // A blank or copied alternate has programming to add or adjust:
          // take the person straight to it.
          if (values.start.type !== 'mirror') {
            // (a copy of another channel is edited the same way: it is a channel)
            await navigate({
              to: '/channels/$channelId/programming',
              params: { channelId: created.id },
            });
          }
        }}
      />

      <DeleteConfirmationDialog
        open={deleting !== undefined}
        title={t`Delete "${deleting?.name ?? ''}"?`}
        body={
          deleting?.active
            ? t`The channel is showing this right now. It will go back to its own programming straight away.`
            : t`This alternate and its programming will be deleted. The channel itself isn't affected.`
        }
        onConfirm={() => {
          if (deleting) void actions.remove(deleting.id);
        }}
        onClose={() => setToDelete(null)}
      />
    </Stack>
  );
}
