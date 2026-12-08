import { Trans, useLingui } from '@lingui/react/macro';
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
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
import {
  useCorrectMusicVideo,
  useMusicVideoReview,
  type MusicFolders,
} from '../../hooks/useMusicVideoMetadata.ts';
import {
  buildConfirm,
  buildCorrection,
  buildUndo,
  hasCorrection,
} from '../../helpers/musicVideoCorrection.ts';
import { Segmented } from '../ui/Segmented.tsx';

const PAGE_SIZE = 15;

const GENRE_LABELS: Record<MusicGenreBucket, string> = {
  pop: 'Pop',
  rock: 'Rock',
  indie_alt: 'Indie / Alternative',
  electronic_dance: 'Electronic / Dance',
  country: 'Country',
};

type ReviewData = NonNullable<ReturnType<typeof useMusicVideoReview>['data']>;
type Item = ReviewData['items'][number];

/** Why the year is, or isn't, in use. */
function YearExplanation({ item }: { item: Item }) {
  switch (item.yearBasis) {
    case 'override':
      return <Trans>Set by you.</Trans>;
    case 'agreed':
      return <Trans>Confirmed: both sources agree.</Trans>;
    case 'disputed':
      return (
        <Trans>
          iTunes's year is used, but MusicBrainz disagrees. One of them is
          wrong, so check it.
        </Trans>
      );
    case 'unconfirmed':
      return (
        <Trans>
          iTunes's year is used. MusicBrainz had nothing to confirm it.
        </Trans>
      );
    case 'pending':
      return (
        <Trans>
          iTunes's year is used. Not yet checked against MusicBrainz.
        </Trans>
      );
    default:
      return <Trans>No year was found.</Trans>;
  }
}

function ReviewRow({ item }: { item: Item }) {
  const { t } = useLingui();
  const { correct, isSaving } = useCorrectMusicVideo();

  const shownYear = item.overrideYear ?? item.year;
  const [year, setYear] = useState(shownYear === null ? '' : String(shownYear));
  const [genres, setGenres] = useState<MusicGenreBucket[]>(item.buckets);
  const [christmas, setChristmas] = useState(item.christmas);

  // Pick up the saved state again after a save or a change of page.
  useEffect(() => {
    setYear(shownYear === null ? '' : String(shownYear));
    setGenres(item.buckets);
    setChristmas(item.christmas);
  }, [item, shownYear]);

  const { patch, dirty, yearValid } = buildCorrection(item, {
    year,
    genres,
    christmas,
  });

  const lookedUpGenres = item.genres
    .slice(0, 4)
    .map((g) => `${g.genre} ×${g.votes}`)
    .join(', ');

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
        {item.fileName}
      </Typography>

      {!item.lookedUp ? (
        <Typography variant="body2" color="text.secondary">
          <Trans>Not looked up yet.</Trans>
        </Typography>
      ) : item.status === 'unparseable' ? (
        <Typography variant="body2" color="text.secondary">
          <Trans>
            The file name can't be split into artist and title, so nothing could
            be looked up.
          </Trans>
        </Typography>
      ) : item.status === 'unmatched' && item.yearItunes === null ? (
        <Typography variant="body2" color="text.secondary">
          <Trans>Nothing was found for this video.</Trans>
        </Typography>
      ) : (
        <>
          <Typography variant="body2">
            iTunes: <strong>{item.yearItunes ?? '—'}</strong> · MusicBrainz:{' '}
            <strong>{item.yearMusicbrainz ?? '—'}</strong> ·{' '}
            <YearExplanation item={item} />
          </Typography>
          {lookedUpGenres && (
            <Typography variant="body2" color="text.secondary">
              <Trans>Looked-up genres: {lookedUpGenres}</Trans>
            </Typography>
          )}
        </>
      )}

      <Stack
        direction={{ xs: 'column', md: 'row' }}
        spacing={2}
        sx={{ mt: 1.5, alignItems: { md: 'flex-start' } }}
      >
        <TextField
          label={t`Year`}
          size="small"
          value={year}
          onChange={(e) => setYear(e.target.value)}
          error={!yearValid}
          helperText={yearValid ? ' ' : t`1900 to 2100`}
          sx={{ width: 110 }}
          slotProps={{ htmlInput: { inputMode: 'numeric' } }}
        />
        <FormGroup row sx={{ flex: 1 }}>
          {MUSIC_GENRE_BUCKETS.map((genre) => (
            <FormControlLabel
              key={genre}
              label={GENRE_LABELS[genre]}
              control={
                <Checkbox
                  size="small"
                  checked={genres.includes(genre)}
                  onChange={(e) =>
                    setGenres(
                      e.target.checked
                        ? [...genres, genre]
                        : genres.filter((g) => g !== genre),
                    )
                  }
                />
              }
            />
          ))}
          <FormControlLabel
            label={t`Christmas`}
            control={
              <Checkbox
                size="small"
                checked={christmas}
                onChange={(e) => setChristmas(e.target.checked)}
              />
            }
          />
        </FormGroup>
        <Stack direction="row" spacing={1}>
          <Button
            variant="contained"
            size="small"
            disabled={!dirty || !yearValid}
            loading={isSaving}
            onClick={() => correct(item.fileKey, patch)}
          >
            <Trans>Save</Trans>
          </Button>
          {buildConfirm(item) !== null &&
            (item.yearBasis === 'disputed' ||
              item.yearBasis === 'unconfirmed' ||
              item.yearBasis === 'pending') && (
              <Button
                size="small"
                disabled={isSaving}
                onClick={() => {
                  const confirm = buildConfirm(item);
                  if (confirm) {
                    correct(item.fileKey, confirm);
                  }
                }}
              >
                <Trans>This year is right</Trans>
              </Button>
            )}
          {hasCorrection(item) && (
            <Button
              size="small"
              disabled={isSaving}
              onClick={() => correct(item.fileKey, buildUndo(item))}
            >
              <Trans>Undo my changes</Trans>
            </Button>
          )}
        </Stack>
      </Stack>
    </Paper>
  );
}

/**
 * Find music videos whose year or genres the lookup couldn't settle (or got
 * wrong) and correct them by hand. A correction is kept through every future
 * lookup, and rule channels pick it up straight away.
 */
export function MusicVideoReviewDialog({
  open,
  onClose,
  pathIncludes,
  pathExcludes,
}: { open: boolean; onClose: () => void } & MusicFolders) {
  const { t } = useLingui();
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<
    'unverified' | 'noyear' | 'overridden' | 'all'
  >('unverified');
  const [offset, setOffset] = useState(0);

  // Search as the person pauses typing, not on every key.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchText);
      setOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchText]);

  const { data, isFetching } = useMusicVideoReview({
    pathIncludes,
    pathExcludes,
    search,
    filter,
    limit: PAGE_SIZE,
    offset,
  });

  const total = data?.total ?? 0;
  const first = total === 0 ? 0 : offset + 1;
  const last = Math.min(offset + PAGE_SIZE, total);

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="lg">
      <DialogTitle>
        <Trans>Review and correct music videos</Trans>
      </DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" sx={{ mb: 2 }}>
          <Trans>
            Each video's year comes from iTunes, and is confirmed where
            MusicBrainz independently agrees. "Unverified years" are the ones
            that were used without that confirmation: iTunes is wrong about one
            in five, so go through them and fix any that are off, or press
            "This year is right" on the ones that are fine. Videos with no year
            at all are on genre channels and in a Mix, but on no decade
            channel, until you give them one. Whatever you set is kept through
            every future lookup.
          </Trans>
        </Typography>

        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={2}
          sx={{ mb: 2, alignItems: { sm: 'center' } }}
        >
          <TextField
            label={t`Search by name`}
            size="small"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            sx={{ minWidth: 260 }}
          />
          <Segmented
            aria-label={t`Which videos to show`}
            value={filter}
            options={[
              { value: 'unverified', label: t`Unverified years` },
              { value: 'noyear', label: t`No year found` },
              { value: 'overridden', label: t`Checked or corrected by me` },
              { value: 'all', label: t`All` },
            ]}
            onChange={(value) => {
              setFilter(value);
              setOffset(0);
            }}
          />
          <Typography variant="body2" color="text.secondary">
            {total === 0 ? (
              isFetching ? (
                <Trans>Loading…</Trans>
              ) : (
                <Trans>Nothing to show.</Trans>
              )
            ) : (
              <Trans>
                {first}–{last} of {total}
              </Trans>
            )}
          </Typography>
        </Stack>

        <Stack spacing={1.5}>
          {data?.items.map((item) => (
            <ReviewRow key={item.fileKey} item={item} />
          ))}
        </Stack>

        {total > PAGE_SIZE && (
          <Box sx={{ display: 'flex', justifyContent: 'center', gap: 1, mt: 2 }}>
            <Button
              size="small"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
            >
              <Trans>Previous</Trans>
            </Button>
            <Button
              size="small"
              disabled={offset + PAGE_SIZE >= total}
              onClick={() => setOffset(offset + PAGE_SIZE)}
            >
              <Trans>Next</Trans>
            </Button>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>
          <Trans>Close</Trans>
        </Button>
      </DialogActions>
    </Dialog>
  );
}
