import { getApiErrorMessage } from '@/helpers/apiError.ts';
import type { AlternateWindow } from '@/helpers/alternates.ts';
import type { NewAlternate } from '@/hooks/useChannelAlternates.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormLabel,
  InputLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useId, useState } from 'react';
import { MonthDayRangePicker, type DateRange } from './MonthDayRangePicker.tsx';

export interface AlternateValues {
  name: string;
  window: AlternateWindow;
  start: NewAlternate['start'];
}

type StartType = NewAlternate['start']['type'];

type Props = {
  open: boolean;
  mode: 'add' | 'edit';
  /** What to show when editing. */
  initial?: { name: string; window: AlternateWindow };
  /** Channels an alternate could mirror. */
  mirrorChoices: { id: string; name: string; number: number }[];
  /** Channels whose programming could be copied. */
  copyChoices: { id: string; name: string; number: number }[];
  /** False while the channel is showing an alternate: its own programming isn't there to copy. */
  canCopy: boolean;
  onClose: () => void;
  onSubmit: (values: AlternateValues) => Promise<unknown>;
};

const CHRISTMAS: DateRange = {
  startMonth: 12,
  startDay: 1,
  endMonth: 12,
  endDay: 25,
};

/** Adding an alternate, or changing the name and dates of one. */
export function AlternateDialog({
  open,
  mode,
  initial,
  mirrorChoices,
  copyChoices,
  canCopy,
  onClose,
  onSubmit,
}: Props) {
  const { t } = useLingui();
  const mirrorLabelId = useId();
  const copyLabelId = useId();
  const [name, setName] = useState('');
  const [range, setRange] = useState<DateRange>(CHRISTMAS);
  const [startType, setStartType] = useState<StartType>('blank');
  const [mirrorId, setMirrorId] = useState('');
  const [copyId, setCopyId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | undefined>();

  // Start fresh each time it opens.
  useEffect(() => {
    if (!open) return;
    setName(initial?.name ?? '');
    setRange(
      initial
        ? {
            startMonth: initial.window.startMonth,
            startDay: initial.window.startDay,
            endMonth: initial.window.endMonth,
            endDay: initial.window.endDay,
          }
        : CHRISTMAS,
    );
    setStartType(canCopy ? 'copy' : 'blank');
    setMirrorId('');
    setCopyId('');
    setError(undefined);
    setSubmitting(false);
  }, [open, initial, canCopy]);

  const valid =
    name.trim().length > 0 &&
    (mode === 'edit' ||
      (startType !== 'mirror' && startType !== 'copyOf') ||
      (startType === 'mirror' && mirrorId !== '') ||
      (startType === 'copyOf' && copyId !== ''));

  const submit = async () => {
    setSubmitting(true);
    setError(undefined);
    try {
      await onSubmit({
        name: name.trim(),
        window: { ...range, enabled: initial?.window.enabled ?? true },
        start:
          startType === 'mirror'
            ? { type: 'mirror', channelId: mirrorId }
            : startType === 'copyOf'
              ? { type: 'copyOf', channelId: copyId }
              : { type: startType },
      });
      onClose();
    } catch (err) {
      setError(
        getApiErrorMessage(err) ?? t`That didn't work. Check the server logs for details.`,
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onClose={submitting ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>
        {mode === 'add' ? (
          <Trans>Add alternate programming</Trans>
        ) : (
          <Trans>Change name and dates</Trans>
        )}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={3} sx={{ mt: 1 }}>
          <TextField
            label={t`Name while it's showing`}
            placeholder={t`Christmas Comedy`}
            helperText={t`On these dates the channel shows under this name in the guide, Plex and the playlist. Its own name (in Properties) isn't changed.`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            fullWidth
          />

          <div>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>
              <Trans>Dates</Trans>
            </Typography>
            <MonthDayRangePicker value={range} onChange={setRange} />
          </div>

          {mode === 'add' && (
            <FormControl>
              <FormLabel>
                <Trans>Start from</Trans>
              </FormLabel>
              <RadioGroup
                value={startType}
                onChange={(e) => setStartType(e.target.value as StartType)}
              >
                <FormControlLabel
                  value="blank"
                  control={<Radio />}
                  label={t`Nothing: I'll add the programming next`}
                />
                <FormControlLabel
                  value="copy"
                  disabled={!canCopy}
                  control={<Radio />}
                  label={
                    canCopy
                      ? t`A copy of this channel's programming, to change afterwards`
                      : t`A copy of this channel's programming (not available while it is showing an alternate)`
                  }
                />
                <FormControlLabel
                  value="copyOf"
                  control={<Radio />}
                  label={t`A copy of another channel's programming, independent of it afterwards`}
                />
                {startType === 'copyOf' && (
                  <FormControl sx={{ mb: 1, ml: 4 }} size="small">
                    <InputLabel id={copyLabelId}>{t`Channel to copy`}</InputLabel>
                    <Select
                      labelId={copyLabelId}
                      label={t`Channel to copy`}
                      value={copyId}
                      onChange={(e) => setCopyId(e.target.value)}
                    >
                      {copyChoices.map((c) => (
                        <MenuItem key={c.id} value={c.id}>
                          {c.number}. {c.name}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                )}
                <FormControlLabel
                  value="mirror"
                  control={<Radio />}
                  label={t`A shuffled mirror of another channel, kept in step with it`}
                />
              </RadioGroup>
              {startType === 'mirror' && (
                <FormControl sx={{ mt: 1, ml: 4 }} size="small">
                  <InputLabel id={mirrorLabelId}>{t`Channel to mirror`}</InputLabel>
                  <Select
                    labelId={mirrorLabelId}
                    label={t`Channel to mirror`}
                    value={mirrorId}
                    onChange={(e) => setMirrorId(e.target.value)}
                  >
                    {mirrorChoices.map((c) => (
                      <MenuItem key={c.id} value={c.id}>
                        {c.number}. {c.name}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              )}
            </FormControl>
          )}

          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button type="button" onClick={onClose} disabled={submitting}>
          <Trans>Cancel</Trans>
        </Button>
        <Button
          type="button"
          variant="contained"
          disabled={!valid || submitting}
          onClick={() => void submit()}
        >
          {mode === 'add' ? <Trans>Add</Trans> : <Trans>Save</Trans>}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
