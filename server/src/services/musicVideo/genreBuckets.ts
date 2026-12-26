/**
 * Which of the genre channels a song belongs to, from the catalogue's own
 * (much finer) genre labels. A song can belong to several: "Smells Like Teen
 * Spirit" is both Rock and Indie/Alt, "Cotton Eye Joe" both Dance and Pop.
 */
import { MUSIC_GENRE_BUCKETS, type MusicGenreBucket } from '@tunarr/types/schemas';
import type { GenreVote } from '../../db/schema/MusicVideoMetadata.ts';

/**
 * Catalogue label (lower case) -> the channels it counts towards. A label
 * may count towards more than one ("Pop/Rock" is both, "Grunge" is rock and
 * alternative). Labels not listed -- R&B, hip-hop, soundtracks -- belong to
 * no genre channel and so only show up in channels with no genre set.
 */
export const GENRE_LABEL_TO_BUCKETS: Readonly<Record<string, MusicGenreBucket[]>> = {
  pop: ['pop'],
  'pop/rock': ['pop', 'rock'],
  'adult contemporary': ['pop'],
  'teen pop': ['pop'],
  'euro pop': ['pop'],
  'synth pop': ['pop'],
  'synthpop': ['pop'],

  rock: ['rock'],
  'hard rock': ['rock'],
  'classic rock': ['rock'],
  'soft rock': ['rock'],
  'glam rock': ['rock'],
  'rock & roll': ['rock'],
  'punk': ['rock'],
  'metal': ['rock'],
  'heavy metal': ['rock'],
  grunge: ['rock', 'indie_alt'],

  alternative: ['indie_alt'],
  'alternative rock': ['indie_alt'],
  'indie rock': ['indie_alt'],
  'indie pop': ['indie_alt'],
  indie: ['indie_alt'],
  'adult alternative': ['indie_alt'],
  britpop: ['indie_alt'],
  'new wave': ['indie_alt'],
  'post-punk': ['indie_alt'],

  dance: ['electronic_dance'],
  electronic: ['electronic_dance'],
  electronica: ['electronic_dance'],
  house: ['electronic_dance'],
  techno: ['electronic_dance'],
  trance: ['electronic_dance'],
  eurodance: ['electronic_dance'],
  club: ['electronic_dance'],
  dubstep: ['electronic_dance'],

  country: ['country'],
  'contemporary country': ['country'],
  'country pop': ['country', 'pop'],
};

/**
 * The genre channels a song belongs to from its own tag labels ("Pop; R&B"
 * is ["Pop", "R&B"]). Unlike catalogue votes these are not a vote to be
 * weighed: whoever tagged the file chose each label, so every label counts
 * and a song is on every channel any of them maps to. Labels that map to no
 * channel (R&B, Hip-Hop, Folk...) add nothing.
 */
export function bucketsForLabels(labels: readonly string[]): MusicGenreBucket[] {
  const wanted = new Set<MusicGenreBucket>();
  for (const label of labels) {
    for (const bucket of GENRE_LABEL_TO_BUCKETS[label.trim().toLowerCase()] ?? []) {
      wanted.add(bucket);
    }
  }
  return MUSIC_GENRE_BUCKETS.filter((b) => wanted.has(b));
}

/** A genre needs at least this share of the votes to count for a song. */
const MIN_SHARE = 0.15;

/**
 * The genre channels a song belongs to. A channel counts if its labels hold
 * a meaningful share of the votes (at least 15%, and at least two votes
 * unless there are fewer than two in all), so one odd label on one release
 * -- Johnny Cash's two "Rock" releases out of 39 -- doesn't file him there.
 */
export function bucketsForVotes(votes: readonly GenreVote[]): MusicGenreBucket[] {
  const total = votes.reduce((sum, v) => sum + v.votes, 0);
  if (total === 0) {
    return [];
  }

  const byBucket = new Map<MusicGenreBucket, number>();
  for (const { genre, votes: n } of votes) {
    for (const bucket of GENRE_LABEL_TO_BUCKETS[genre.toLowerCase()] ?? []) {
      byBucket.set(bucket, (byBucket.get(bucket) ?? 0) + n);
    }
  }

  const needVotes = Math.min(2, total);
  return MUSIC_GENRE_BUCKETS.filter((bucket) => {
    const n = byBucket.get(bucket) ?? 0;
    return n >= needVotes && n / total >= MIN_SHARE;
  });
}

/** 1987 -> 1980. */
export function decadeOf(year: number): number {
  return Math.floor(year / 10) * 10;
}
