import { Trans, useLingui } from '@lingui/react/macro';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Typography,
} from '@mui/material';
import { useEffect, useId, useState } from 'react';

type Props = {
  open: boolean;
  onClose: () => void;
  /** The channel the mirror follows now. */
  currentSourceId: string | undefined;
  /** Channels it could follow: ordinary ones, not mirrors, not itself. */
  choices: { id: string; name: string; number: number }[];
  onSubmit: (sourceChannelId: string) => Promise<unknown>;
};

/**
 * Changes which channel a mirror follows. That is the one thing to change
 * about a mirror: it plays whatever its source is showing, in its own shuffled
 * order, so there is nothing else to set.
 */
export function ChangeMirrorSourceDialog({
  open,
  onClose,
  currentSourceId,
  choices,
  onSubmit,
}: Props) {
  const { t } = useLingui();
  const labelId = useId();
  const [selected, setSelected] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setSelected(currentSourceId ?? '');
      setSubmitting(false);
    }
  }, [open, currentSourceId]);

  const submit = async () => {
    setSubmitting(true);
    try {
      await onSubmit(selected);
      onClose();
    } catch {
      // The reason is shown by the hook's error message; keep the dialog open.
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onClose={submitting ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>
        <Trans>Change the channel this follows</Trans>
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          <Trans>
            It will play whatever the channel you choose is showing, in its own
            shuffled order, and keep following it. Its name, number and
            settings stay as they are.
          </Trans>
        </Typography>
        <FormControl fullWidth size="small">
          <InputLabel id={labelId}>{t`Channel to follow`}</InputLabel>
          <Select
            labelId={labelId}
            label={t`Channel to follow`}
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
          >
            {choices.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.number}. {c.name}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      </DialogContent>
      <DialogActions>
        <Button type="button" onClick={onClose} disabled={submitting}>
          <Trans>Cancel</Trans>
        </Button>
        <Button
          type="button"
          variant="contained"
          disabled={submitting || selected === '' || selected === currentSourceId}
          onClick={() => void submit()}
        >
          <Trans>Change</Trans>
        </Button>
      </DialogActions>
    </Dialog>
  );
}
