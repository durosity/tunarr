import { Trans, useLingui } from '@lingui/react/macro';
import {
  Button,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Typography,
} from '@mui/material';
import { MAX_DAYS_IN_MONTH } from '@tunarr/shared/util';
import { useId } from 'react';

export interface DateRange {
  startMonth: number;
  startDay: number;
  endMonth: number;
  endDay: number;
}

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

const monthName = (month: number) =>
  new Date(2000, month - 1, 1).toLocaleString(undefined, { month: 'long' });

const daysIn = (month: number) =>
  Array.from({ length: MAX_DAYS_IN_MONTH[month] ?? 31 }, (_, i) => i + 1);

const clampDay = (month: number, day: number) =>
  Math.min(day, MAX_DAYS_IN_MONTH[month] ?? 31);

type Props = {
  value: DateRange;
  onChange: (value: DateRange) => void;
  disabled?: boolean;
};

/**
 * Two days of the year, such as 1 December to 25 December. They repeat every
 * year, both days count, and the range may cross New Year. A day that doesn't
 * exist in the chosen month (30 February) can't be picked.
 */
export function MonthDayRangePicker({ value, onChange, disabled }: Props) {
  const { t } = useLingui();
  const id = useId();

  const row = (
    key: string,
    label: string,
    month: number,
    day: number,
    set: (month: number, day: number) => void,
  ) => (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
      <Typography sx={{ width: 60 }}>{label}</Typography>
      <FormControl size="small" sx={{ minWidth: 150 }} disabled={disabled}>
        <InputLabel id={`${id}-${key}-month`}>{t`Month`}</InputLabel>
        <Select
          labelId={`${id}-${key}-month`}
          label={t`Month`}
          value={month}
          onChange={(e) => {
            const newMonth = Number(e.target.value);
            set(newMonth, clampDay(newMonth, day));
          }}
        >
          {MONTHS.map((m) => (
            <MenuItem key={m} value={m}>
              {monthName(m)}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
      <FormControl size="small" sx={{ minWidth: 90 }} disabled={disabled}>
        <InputLabel id={`${id}-${key}-day`}>{t`Day`}</InputLabel>
        <Select
          labelId={`${id}-${key}-day`}
          label={t`Day`}
          value={day}
          onChange={(e) => set(month, Number(e.target.value))}
        >
          {daysIn(month).map((d) => (
            <MenuItem key={d} value={d}>
              {d}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
    </Stack>
  );

  return (
    <Stack spacing={2}>
      {row('from', t`From`, value.startMonth, value.startDay, (m, d) =>
        onChange({ ...value, startMonth: m, startDay: d }),
      )}
      {row('until', t`Until`, value.endMonth, value.endDay, (m, d) =>
        onChange({ ...value, endMonth: m, endDay: d }),
      )}
      <Typography variant="caption" color="text.secondary">
        <Trans>
          Every year. Both days are included, and a range can cross New Year,
          e.g. 20 December to 5 January.
        </Trans>
      </Typography>
      <div>
        <Button
          type="button"
          size="small"
          variant="outlined"
          disabled={disabled}
          onClick={() =>
            onChange({ startMonth: 12, startDay: 1, endMonth: 12, endDay: 25 })
          }
        >
          <Trans>Use Christmas dates (1 Dec to 25 Dec)</Trans>
        </Button>
      </div>
    </Stack>
  );
}
