import { Trans, useLingui } from '@lingui/react/macro';
import {
  Box,
  Checkbox,
  FormControl,
  FormControlLabel,
  FormHelperText,
  InputLabel,
  MenuItem,
  Select,
  Skeleton,
  Stack,
  Typography,
} from '@mui/material';
import { Controller } from 'react-hook-form';
import { useChannelFormContext } from '../../hooks/useChannelFormContext.ts';
import { useFillerLists } from '../../hooks/useFillerLists.ts';
import { RouterLink } from '../base/RouterLink.tsx';
import { Segmented } from '../ui/Segmented.tsx';

function secondsToMs(seconds: number): number {
  return Math.round(seconds * 1000);
}

function msToSeconds(ms: number): number {
  return Math.round(ms / 1000);
}

const DURATION_OPTIONS_S = [10, 15, 20, 30, 45, 60, 90, 120];

export function ChannelAdBreakConfig() {
  const { t } = useLingui();
  const { control, watch, setValue } = useChannelFormContext();
  const { data: fillerLists, isPending: fillerListsLoading } =
    useFillerLists();

  const enabled = watch('adBreakConfig.enabled');
  const targetMode = watch('adBreakConfig.target.mode');

  if (fillerListsLoading) {
    return <Skeleton />;
  }

  return (
    <Box>
      <Typography variant="h5" sx={{ mb: 1 }}>
        <Trans>Ad Breaks</Trans>
      </Typography>
      <Typography variant="body1" sx={{ mb: 2 }}>
        <Trans>
          Insert a break of ads from a filler list after every so many items
          in this channel's lineup -- e.g. a break after every 3 music
          videos. Only applies to a hand-edited (manual) lineup, not a
          time/random schedule. After changing these settings, use the{' '}
          <strong>Apply Ad Breaks</strong> action on the channel's Programming
          page to rebuild the breaks against the current lineup.
        </Trans>
      </Typography>

      <Controller
        control={control}
        name="adBreakConfig.enabled"
        render={({ field }) => (
          <FormControlLabel
            control={<Checkbox {...field} checked={field.value} />}
            label={t`Enable ad breaks for this channel`}
          />
        )}
      />

      {enabled && (
        <Stack spacing={2} sx={{ mt: 2, maxWidth: 480 }}>
          {fillerLists && fillerLists.length === 0 ? (
            <Typography>
              <Trans>
                You haven't created any filler lists yet! Go to the{' '}
                <RouterLink to="/library/fillers">Filler Lists</RouterLink>{' '}
                page to create one -- that's where the ads themselves come
                from.
              </Trans>
            </Typography>
          ) : (
            <Controller
              control={control}
              name="adBreakConfig.fillerListId"
              // Ad breaks need a list to take the ads from; say so here
              // rather than let the save fail with a bare "Bad Request".
              rules={{
                validate: (value) =>
                  !enabled || !!value || t`Choose a filler list for the ads.`,
              }}
              render={({ field, fieldState }) => (
                <FormControl fullWidth error={!!fieldState.error}>
                  <InputLabel>{t`Ad Filler List`}</InputLabel>
                  <Select label={t`Ad Filler List`} {...field}>
                    {(fillerLists ?? []).map((list) => (
                      <MenuItem key={list.id} value={list.id}>
                        {list.name}
                      </MenuItem>
                    ))}
                  </Select>
                  {fieldState.error && (
                    <FormHelperText>{fieldState.error.message}</FormHelperText>
                  )}
                </FormControl>
              )}
            />
          )}

          <Controller
            control={control}
            name="adBreakConfig.everyNItems"
            rules={{ min: 1 }}
            render={({ field }) => (
              <FormControl fullWidth>
                <InputLabel>{t`Break after every`}</InputLabel>
                <Select
                  label={t`Break after every`}
                  value={field.value}
                  onChange={(e) => field.onChange(Number(e.target.value))}
                >
                  {[1, 2, 3, 4, 5, 6, 8, 10, 15, 20].map((n) => (
                    <MenuItem key={n} value={n}>
                      {n === 1 ? t`every item` : t`${n} items`}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            )}
          />

          <Segmented
            aria-label={t`Ad break target mode`}
            value={targetMode ?? 'count'}
            options={[
              { value: 'count', label: t`By ad count` },
              { value: 'duration', label: t`By break duration` },
            ]}
            onChange={(mode) => {
              if (mode === 'count') {
                setValue('adBreakConfig.target', {
                  mode: 'count',
                  adCount: 1,
                });
              } else {
                setValue('adBreakConfig.target', {
                  mode: 'duration',
                  breakDurationMs: secondsToMs(30),
                  breakDurationMinMs: secondsToMs(30),
                  breakDurationMaxMs: secondsToMs(30),
                });
              }
            }}
          />

          {targetMode === 'count' && (
            <Controller
              control={control}
              name="adBreakConfig.target.adCount"
              rules={{ min: 1 }}
              render={({ field }) => (
                <FormControl fullWidth>
                  <InputLabel>{t`Number of ads per break`}</InputLabel>
                  <Select
                    label={t`Number of ads per break`}
                    value={field.value ?? 1}
                    onChange={(e) => field.onChange(Number(e.target.value))}
                  >
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <MenuItem key={n} value={n}>
                        {n}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              )}
            />
          )}

          {targetMode === 'duration' && (
            <Stack direction="row" spacing={2}>
              <Controller
                control={control}
                name="adBreakConfig.target.breakDurationMinMs"
                rules={{ min: 1 }}
                render={({ field }) => (
                  <FormControl fullWidth>
                    <InputLabel>{t`Min break length (s)`}</InputLabel>
                    <Select
                      label={t`Min break length (s)`}
                      value={
                        field.value !== undefined
                          ? msToSeconds(field.value)
                          : 30
                      }
                      onChange={(e) =>
                        field.onChange(secondsToMs(Number(e.target.value)))
                      }
                    >
                      {DURATION_OPTIONS_S.map((s) => (
                        <MenuItem key={s} value={s}>
                          {s}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                )}
              />
              <Controller
                control={control}
                name="adBreakConfig.target.breakDurationMaxMs"
                rules={{ min: 1 }}
                render={({ field }) => (
                  <FormControl fullWidth>
                    <InputLabel>{t`Max break length (s)`}</InputLabel>
                    <Select
                      label={t`Max break length (s)`}
                      value={
                        field.value !== undefined
                          ? msToSeconds(field.value)
                          : 30
                      }
                      onChange={(e) =>
                        field.onChange(secondsToMs(Number(e.target.value)))
                      }
                    >
                      {DURATION_OPTIONS_S.map((s) => (
                        <MenuItem key={s} value={s}>
                          {s}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                )}
              />
            </Stack>
          )}
        </Stack>
      )}
    </Box>
  );
}
