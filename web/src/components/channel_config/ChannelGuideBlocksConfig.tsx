import { Trans, useLingui } from '@lingui/react/macro';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import {
  Box,
  Button,
  Checkbox,
  FormControl,
  FormControlLabel,
  FormHelperText,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { GuideBlockHourChoices } from '@tunarr/types/schemas';
import { Controller, useFieldArray } from 'react-hook-form';
import { useChannelFormContext } from '../../hooks/useChannelFormContext.ts';
import { previewBlockTimes } from './guideBlockTimes.ts';

const MAX_ENTRIES = 24;

/**
 * Show a channel's guide (in Plex and in Tunarr's own Guide) as long blocks of
 * the same text, instead of a box per programme. For channels of short items,
 * such as music videos, where the real guide is too small to read. Only the
 * guide changes; what plays does not.
 */
export function ChannelGuideBlocksConfig() {
  const { t } = useLingui();
  const { control, watch } = useChannelFormContext();
  const { fields, append, remove } = useFieldArray({
    control,
    name: 'guideBlocks.entries',
  });

  const enabled = !!watch('guideBlocks.enabled');
  const hours = Number(watch('guideBlocks.hours') ?? 2);
  // Staggered unless switched off, including for blocks saved before the
  // option existed.
  const stagger = watch('guideBlocks.stagger') ?? true;

  return (
    <Box sx={{ mt: 2 }}>
      <Controller
        control={control}
        name="guideBlocks.enabled"
        render={({ field }) => (
          <FormControl>
            <FormControlLabel
              control={<Checkbox {...field} checked={!!field.value} />}
              label={t`Show long blocks in the TV guide instead of the real programmes`}
            />
            <FormHelperText>
              <Trans>
                For channels of short items, like music videos, whose guide
                boxes are too small to read. The guide shows a few long blocks
                with your own title and description instead. Only the guide
                changes, not what plays. While an alternate with its own
                blocks switched on is showing, its blocks are used instead.
              </Trans>
            </FormHelperText>
          </FormControl>
        )}
      />

      {enabled && (
        <Stack spacing={2} sx={{ mt: 2, ml: 4 }}>
          <Controller
            control={control}
            name="guideBlocks.hours"
            render={({ field }) => (
              <FormControl size="small" sx={{ maxWidth: 220 }}>
                <InputLabel id="guide-block-hours-label">{t`Block length`}</InputLabel>
                <Select
                  labelId="guide-block-hours-label"
                  label={t`Block length`}
                  value={field.value ?? 2}
                  onChange={(e) => field.onChange(Number(e.target.value))}
                >
                  {GuideBlockHourChoices.map((h) => (
                    <MenuItem key={h} value={h}>
                      {h === 1 ? t`1 hour` : t`${h} hours`}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            )}
          />
          <Controller
            control={control}
            name="guideBlocks.stagger"
            render={({ field }) => (
              <FormControl>
                <FormControlLabel
                  control={
                    <Checkbox
                      {...field}
                      checked={field.value ?? true}
                      onChange={(e) => field.onChange(e.target.checked)}
                    />
                  }
                  label={t`Stagger the blocks`}
                />
                <FormHelperText>
                  <Trans>
                    Each channel's blocks start at their own time, and vary a
                    little in length, like a real TV guide, instead of every
                    channel's starting on the hour and lasting exactly the same.
                  </Trans>
                </FormHelperText>
              </FormControl>
            )}
          />
          <Typography variant="caption" color="text.secondary">
            {stagger
              ? t`Blocks are about ${hours} ${hours === 1 ? 'hour' : 'hours'} long, though they can run from half to one and a half times that. They start at times of their own, on the quarter hour, and carry on past midnight.`
              : t`Blocks run ${previewBlockTimes(hours).join(', ')} and so on, starting from midnight.`}
          </Typography>

          <Typography variant="subtitle2">
            <Trans>
              What the blocks say (used in turn through the day, starting again
              when they run out)
            </Trans>
          </Typography>

          {fields.map((entry, index) => (
            <Stack
              key={entry.id}
              direction="row"
              spacing={1}
              sx={{ alignItems: 'flex-start' }}
            >
              <Controller
                control={control}
                name={`guideBlocks.entries.${index}.title`}
                render={({ field }) => (
                  <TextField
                    {...field}
                    value={field.value ?? ''}
                    size="small"
                    label={t`Title`}
                    placeholder={t`The channel's name`}
                    sx={{ width: 260 }}
                  />
                )}
              />
              <Controller
                control={control}
                name={`guideBlocks.entries.${index}.description`}
                render={({ field }) => (
                  <TextField
                    {...field}
                    value={field.value ?? ''}
                    size="small"
                    multiline
                    minRows={1}
                    maxRows={4}
                    label={t`Description`}
                    placeholder={t`e.g. The best of 90s music`}
                    sx={{ flexGrow: 1 }}
                  />
                )}
              />
              <IconButton
                aria-label={t`Remove this text`}
                disabled={fields.length <= 1}
                onClick={() => remove(index)}
              >
                <DeleteIcon />
              </IconButton>
            </Stack>
          ))}

          <Box>
            <Button
              size="small"
              startIcon={<AddIcon />}
              disabled={fields.length >= MAX_ENTRIES}
              onClick={() => append({ title: '', description: '' })}
            >
              <Trans>Add another</Trans>
            </Button>
          </Box>
        </Stack>
      )}
    </Box>
  );
}
