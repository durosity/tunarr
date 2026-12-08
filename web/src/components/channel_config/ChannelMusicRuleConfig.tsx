import { Trans, useLingui } from '@lingui/react/macro';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  FormGroup,
  LinearProgress,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import {
  MUSIC_GENRE_BUCKETS,
  type MusicGenreBucket,
} from '@tunarr/types/schemas';
import { useEffect, useState } from 'react';
import { Controller } from 'react-hook-form';
import {
  useMusicVideoLookupControls,
  useMusicVideoLookupReport,
} from '../../hooks/useMusicVideoMetadata.ts';
import { useChannelFormContext } from '../../hooks/useChannelFormContext.ts';
import { MusicVideoReviewDialog } from './MusicVideoReviewDialog.tsx';

const DECADES = [1960, 1970, 1980, 1990, 2000, 2010, 2020];

const GENRE_LABELS: Record<MusicGenreBucket, string> = {
  pop: 'Pop',
  rock: 'Rock',
  indie_alt: 'Indie / Alternative',
  electronic_dance: 'Electronic / Dance',
  country: 'Country',
};

/** The form leaves optional fields undefined until they're touched. */
const listOf = <T,>(value: T[] | undefined): T[] => value ?? [];

const toList = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

/**
 * One folder fragment per line. Keeps the text being typed separately from
 * the list it produces, since turning "a\n" into ["a"] and back would eat the
 * newline just typed and make a second line impossible to start.
 */
function FolderListField({
  label,
  helperText,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  helperText: string;
  placeholder: string;
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const [text, setText] = useState(value.join('\n'));

  // Pick up changes made from outside (a form reset), but not our own.
  useEffect(() => {
    if (value.join('\n') !== toList(text).join('\n')) {
      setText(value.join('\n'));
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only react to the value
  }, [value]);

  return (
    <TextField
      label={label}
      helperText={helperText}
      placeholder={placeholder}
      value={text}
      multiline
      minRows={2}
      fullWidth
      onChange={(e) => {
        setText(e.target.value);
        onChange(toList(e.target.value));
      }}
    />
  );
}

function LookupStatus({
  pathIncludes,
  pathExcludes,
}: {
  pathIncludes: string[];
  pathExcludes: string[];
}) {
  const { t } = useLingui();
  const { data: report } = useMusicVideoLookupReport({
    pathIncludes,
    pathExcludes,
  });
  const lookup = useMusicVideoLookupControls();
  const [reviewOpen, setReviewOpen] = useState(false);

  if (!report) {
    return null;
  }

  const { progress } = report;
  const done = report.files - report.pending;
  const years = report.years;
  const trusted = (years['agreed'] ?? 0) + (years['override'] ?? 0);
  const unverified =
    (years['disputed'] ?? 0) + (years['unconfirmed'] ?? 0) + (years['pending'] ?? 0);
  // Videos never looked up, plus matched ones still waiting for the second
  // source to check their year.
  const outstanding = report.pending + (years['pending'] ?? 0);
  const decades = Object.entries(report.decades).sort(([a], [b]) =>
    a.localeCompare(b),
  );

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6" sx={{ mb: 1 }}>
        <Trans>Music video lookup</Trans>
      </Typography>
      <Typography variant="body2" sx={{ mb: 1 }}>
        <Trans>
          Neither Plex nor the files know a music video's real release year or
          genre, so Tunarr looks them up by artist and title. It takes a few
          seconds per video, runs in the background, and only needs doing once
          per video.
        </Trans>
      </Typography>

      {report.files === 0 ? (
        <Alert severity="info">
          <Trans>
            No music videos found in these folders. Add a folder above and
            save.
          </Trans>
        </Alert>
      ) : (
        <>
          <Typography>
            <Trans>
              {done} of {report.files} looked up: {report.matched} found,{' '}
              {report.unmatched} found nothing, {report.unparseable} have names
              Tunarr can't split into artist and title.
            </Trans>
          </Typography>

          {progress.running && (
            <Box sx={{ my: 1 }}>
              <LinearProgress
                variant="determinate"
                value={
                  progress.total === 0
                    ? 0
                    : (progress.processed / progress.total) * 100
                }
              />
              <Typography variant="caption">
                <Trans>
                  Looking up… {progress.processed} of {progress.total} this
                  run.
                </Trans>
              </Typography>
            </Box>
          )}

          {progress.pausedUntil && (
            <Alert severity="info" sx={{ my: 1 }}>
              <Trans>
                MusicBrainz, the second source used to check years, is busy
                right now. Waiting until{' '}
                {new Date(progress.pausedUntil).toLocaleTimeString()} to try
                again. {progress.deferred} checks are postponed; nothing is
                lost, and they carry on automatically.
              </Trans>
            </Alert>
          )}

          {progress.error && (
            <Alert severity="warning" sx={{ my: 1 }}>
              <Trans>
                The last lookup stopped early: {progress.error} Start it again
                to carry on where it left off.
              </Trans>
            </Alert>
          )}

          {decades.length > 0 && (
            <Typography variant="body2" sx={{ mt: 1 }}>
              <strong>
                <Trans>By decade:</Trans>
              </strong>{' '}
              {decades.map(([decade, n]) => `${decade}s ${n}`).join(' · ')}
            </Typography>
          )}
          <Typography variant="body2">
            <strong>
              <Trans>Years:</Trans>
            </strong>{' '}
            <Trans>
              {trusted} confirmed (both sources agree, or set by you) ·{' '}
              {unverified} from iTunes alone, unconfirmed ({years['disputed'] ?? 0}{' '}
              where MusicBrainz disagrees) · {years['none'] ?? 0} with no year.
              Unconfirmed years are used, but are wrong about one time in five:
              use Review and correct to go through them.
            </Trans>
          </Typography>
          {report.matched > 0 && (
            <Typography variant="body2">
              <strong>
                <Trans>By genre:</Trans>
              </strong>{' '}
              {MUSIC_GENRE_BUCKETS.map(
                (g) => `${GENRE_LABELS[g]} ${report.genres[g] ?? 0}`,
              ).join(' · ')}
              {' — '}
              <Trans>a song can be in more than one genre.</Trans>
            </Typography>
          )}
          {report.christmas > 0 && (
            <Typography variant="body2">
              <Trans>
                {report.christmas} Christmas songs are kept off every channel
                that has a rule.
              </Trans>
            </Typography>
          )}

          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            {progress.running ? (
              <Button
                variant="outlined"
                size="small"
                loading={lookup.isStopping}
                onClick={() => lookup.stop()}
              >
                <Trans>Stop lookup</Trans>
              </Button>
            ) : (
              <Button
                variant="contained"
                size="small"
                loading={lookup.isStarting}
                disabled={outstanding === 0}
                onClick={() => lookup.start({ pathIncludes, pathExcludes })}
              >
                {outstanding === 0
                  ? t`All looked up and checked`
                  : t`Look up and check ${outstanding} videos`}
              </Button>
            )}
            <Button
              variant="outlined"
              size="small"
              onClick={() => setReviewOpen(true)}
            >
              <Trans>Review and correct…</Trans>
            </Button>
            {!progress.running && report.unmatched > 0 && (
              <Button
                variant="outlined"
                size="small"
                loading={lookup.isStarting}
                onClick={() =>
                  lookup.start({
                    pathIncludes,
                    pathExcludes,
                    retryUnmatched: true,
                  })
                }
              >
                <Trans>Retry the {report.unmatched} that found nothing</Trans>
              </Button>
            )}
          </Stack>

          {report.unmatchedSample.length > 0 && (
            <Box sx={{ mt: 2 }}>
              <Typography variant="caption" color="text.secondary">
                <Trans>
                  Some that found nothing (these only appear in channels with
                  no decade or genre):
                </Trans>
              </Typography>
              <Typography
                variant="caption"
                component="div"
                sx={{ fontFamily: 'monospace', mt: 0.5 }}
              >
                {report.unmatchedSample.slice(0, 8).join(' • ')}
              </Typography>
            </Box>
          )}
        </>
      )}
      <MusicVideoReviewDialog
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        pathIncludes={pathIncludes}
        pathExcludes={pathExcludes}
      />
    </Paper>
  );
}

export function ChannelMusicRuleConfig() {
  const { control, watch } = useChannelFormContext();
  const watched = watch('musicRule');
  const rule = {
    decades: listOf(watched?.decades),
    genres: listOf(watched?.genres),
    pathIncludes: listOf(watched?.pathIncludes),
    pathExcludes: listOf(watched?.pathExcludes),
  };
  const hasRule =
    rule.decades.length > 0 ||
    rule.genres.length > 0 ||
    rule.pathIncludes.length > 0;

  return (
    <Stack spacing={3} sx={{ maxWidth: 720 }}>
      <Box>
        <Typography variant="h5" sx={{ mb: 1 }}>
          <Trans>Music Rule</Trans>
        </Typography>
        <Typography variant="body1">
          <Trans>
            Fill this channel with every music video that fits a rule, freshly
            shuffled, instead of choosing videos by hand. It updates itself as
            videos are looked up or added. A song can have several genres, so
            it can be on several genre channels. Christmas songs are never
            included.
          </Trans>
        </Typography>
      </Box>

      {hasRule ? (
        <Alert severity="info">
          <Trans>
            This channel's programming is built from this rule, so it can't be
            edited by hand. Clear the rule to go back to choosing videos
            yourself.
          </Trans>
        </Alert>
      ) : (
        <Alert severity="success">
          <Trans>
            No rule set: this is an ordinary channel. Choose a decade, a genre
            or a folder below to make it a rule channel.
          </Trans>
        </Alert>
      )}

      <Box>
        <Typography variant="subtitle1">
          <Trans>Decades</Trans>
        </Typography>
        <Controller
          control={control}
          name="musicRule.decades"
          render={({ field }) => (
            <FormGroup row>
              {DECADES.map((decade) => (
                <FormControlLabel
                  key={decade}
                  label={`${decade}s`}
                  control={
                    <Checkbox
                      checked={listOf(field.value).includes(decade)}
                      onChange={(e) =>
                        field.onChange(
                          e.target.checked
                            ? [...listOf(field.value), decade].sort()
                            : listOf(field.value).filter((d) => d !== decade),
                        )
                      }
                    />
                  }
                />
              ))}
            </FormGroup>
          )}
        />
      </Box>

      <Box>
        <Typography variant="subtitle1">
          <Trans>Genres</Trans>
        </Typography>
        <Controller
          control={control}
          name="musicRule.genres"
          render={({ field }) => (
            <FormGroup row>
              {MUSIC_GENRE_BUCKETS.map((genre) => (
                <FormControlLabel
                  key={genre}
                  label={GENRE_LABELS[genre]}
                  control={
                    <Checkbox
                      checked={listOf(field.value).includes(genre)}
                      onChange={(e) =>
                        field.onChange(
                          e.target.checked
                            ? [...listOf(field.value), genre]
                            : listOf(field.value).filter((g) => g !== genre),
                        )
                      }
                    />
                  }
                />
              ))}
            </FormGroup>
          )}
        />
        <Typography variant="caption" color="text.secondary">
          <Trans>
            With decades and genres both chosen, a video must fit both. With
            neither, the channel takes every video in the folders below (a
            "Mix").
          </Trans>
        </Typography>
      </Box>

      <Controller
        control={control}
        name="musicRule.pathIncludes"
        render={({ field }) => (
          <FolderListField
            label="Only use videos in folders containing…"
            helperText="One per line. Part of a folder path is enough, e.g. /Music Videos/Normal/"
            placeholder="/Music Videos/Normal/"
            value={listOf(field.value)}
            onChange={field.onChange}
          />
        )}
      />

      <Controller
        control={control}
        name="musicRule.pathExcludes"
        render={({ field }) => (
          <FolderListField
            label="Never use videos in folders containing…"
            helperText="One per line, e.g. /Channels/ to keep recorded broadcasts out."
            placeholder="/Channels/"
            value={listOf(field.value)}
            onChange={field.onChange}
          />
        )}
      />

      <LookupStatus
        pathIncludes={rule.pathIncludes}
        pathExcludes={rule.pathExcludes}
      />
    </Stack>
  );
}
