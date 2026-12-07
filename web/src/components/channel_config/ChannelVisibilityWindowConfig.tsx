import { Trans, useLingui } from '@lingui/react/macro';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControl,
  FormControlLabel,
  FormHelperText,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Typography,
} from '@mui/material';
import {
  isHiddenByVisibilityWindow,
  MAX_DAYS_IN_MONTH,
  monthDayOf,
} from '@tunarr/shared/util';
import { Controller } from 'react-hook-form';
import { useChannelFormContext } from '../../hooks/useChannelFormContext.ts';

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

const monthName = (month: number) =>
  new Date(2000, month - 1, 1).toLocaleString(undefined, { month: 'long' });

/**
 * Show a channel only for part of the year, such as Christmas channels from
 * 1 December to 26 December. Outside the dates the channel is hidden exactly
 * as Stealth Mode hides it, and comes back by itself next year.
 */
export function ChannelVisibilityWindowConfig() {
  const { t } = useLingui();
  const { control, watch, setValue } = useChannelFormContext();

  const window = watch('visibilityWindow');
  const enabled = !!window?.enabled;

  // A day that doesn't exist in the chosen month (30 February) can't be picked.
  const dayChoices = (month: number | undefined) =>
    Array.from({ length: MAX_DAYS_IN_MONTH[month ?? 1] ?? 31 }, (_, i) => i + 1);

  const clampDay = (
    dayField: 'visibilityWindow.startDay' | 'visibilityWindow.endDay',
    month: number,
    day: number | undefined,
  ) => {
    const max = MAX_DAYS_IN_MONTH[month] ?? 31;
    if ((day ?? 1) > max) {
      setValue(dayField, max, { shouldDirty: true });
    }
  };

  const today = new Date();
  const hiddenToday =
    window !== undefined &&
    window.startMonth !== undefined &&
    window.startDay !== undefined &&
    window.endMonth !== undefined &&
    window.endDay !== undefined &&
    isHiddenByVisibilityWindow(
      {
        enabled,
        startMonth: window.startMonth,
        startDay: window.startDay,
        endMonth: window.endMonth,
        endDay: window.endDay,
      },
      monthDayOf(today),
    );

  const dateSelect = (
    label: string,
    monthName_: 'visibilityWindow.startMonth' | 'visibilityWindow.endMonth',
    dayName: 'visibilityWindow.startDay' | 'visibilityWindow.endDay',
    month: number | undefined,
  ) => (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
      <Typography sx={{ width: 60 }}>{label}</Typography>
      <Controller
        control={control}
        name={monthName_}
        render={({ field }) => (
          <FormControl size="small" sx={{ minWidth: 150 }}>
            <InputLabel>{t`Month`}</InputLabel>
            <Select
              label={t`Month`}
              value={field.value ?? 1}
              onChange={(e) => {
                const newMonth = Number(e.target.value);
                field.onChange(newMonth);
                clampDay(dayName, newMonth, watch(dayName));
              }}
            >
              {MONTHS.map((m) => (
                <MenuItem key={m} value={m}>
                  {monthName(m)}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}
      />
      <Controller
        control={control}
        name={dayName}
        render={({ field }) => (
          <FormControl size="small" sx={{ minWidth: 90 }}>
            <InputLabel>{t`Day`}</InputLabel>
            <Select
              label={t`Day`}
              value={field.value ?? 1}
              onChange={(e) => field.onChange(Number(e.target.value))}
            >
              {dayChoices(month).map((d) => (
                <MenuItem key={d} value={d}>
                  {d}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}
      />
    </Stack>
  );

  return (
    <Box sx={{ mt: 1 }}>
      <Controller
        control={control}
        name="visibilityWindow.enabled"
        render={({ field }) => (
          <FormControl>
            <FormControlLabel
              control={<Checkbox {...field} checked={!!field.value} />}
              label={t`Only show this channel between certain dates`}
            />
            <FormHelperText>
              <Trans>
                For seasonal channels, like Christmas. Outside the dates the
                channel is hidden in exactly the same way as Stealth Mode, and
                it comes back by itself every year. Your Stealth Mode setting
                is left alone.
              </Trans>
            </FormHelperText>
          </FormControl>
        )}
      />

      {enabled && (
        <Stack spacing={2} sx={{ mt: 2, ml: 4 }}>
          {dateSelect(
            t`From`,
            'visibilityWindow.startMonth',
            'visibilityWindow.startDay',
            window?.startMonth,
          )}
          {dateSelect(
            t`Until`,
            'visibilityWindow.endMonth',
            'visibilityWindow.endDay',
            window?.endMonth,
          )}
          <Typography variant="caption" color="text.secondary">
            <Trans>
              Both days are included. A range can cross New Year, e.g. 20
              December to 5 January.
            </Trans>
          </Typography>

          <Box>
            <Button
              size="small"
              variant="outlined"
              onClick={() => {
                const opts = { shouldDirty: true };
                setValue('visibilityWindow.startMonth', 12, opts);
                setValue('visibilityWindow.startDay', 1, opts);
                setValue('visibilityWindow.endMonth', 12, opts);
                setValue('visibilityWindow.endDay', 26, opts);
              }}
            >
              <Trans>Use Christmas dates (1 Dec to 26 Dec)</Trans>
            </Button>
          </Box>

          <Alert severity={hiddenToday ? 'warning' : 'success'}>
            {hiddenToday ? (
              <Trans>
                Today is outside these dates, so this channel is hidden right
                now.
              </Trans>
            ) : (
              <Trans>Today is inside these dates, so this channel is shown.</Trans>
            )}
          </Alert>
        </Stack>
      )}
    </Box>
  );
}
