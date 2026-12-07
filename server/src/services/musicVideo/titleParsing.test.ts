import { describe, expect, test } from 'vitest';
import {
  looksLikeChristmas,
  musicVideoFileKey,
  parseArtistTitle,
} from './titleParsing.ts';

describe('parseArtistTitle', () => {
  // Every case here is a real file name from the library.
  test.each([
    ['Avril Lavigne - Sk8er Boi (Official Video).mp4', 'Avril Lavigne', 'Sk8er Boi'],
    ['blink-182 - All The Small Things (Official Music Video).mp4', 'blink-182', 'All The Small Things'],
    ['Fleetwood Mac (revival) - Go Your Own Way.mp4', 'Fleetwood Mac', 'Go Your Own Way'],
    ['LeAnn Rimes - How Do I Live - Top Of The Pops - May 1998.mp4', 'LeAnn Rimes', 'How Do I Live'],
    ["Johnny Rivers - Slow dancin' (1977) 448k AC3.avi", 'Johnny Rivers', "Slow dancin'"],
    ['Meat Puppets - Backwater HD.mp4', 'Meat Puppets', 'Backwater'],
    ['Bare Naked Ladies - One week lyrics.mp4', 'Bare Naked Ladies', 'One week'],
    ['Ace Of Base - (Live glimpse - Chile 1994) All That She Wants.mp4', 'Ace Of Base', 'All That She Wants'],
    ['Brothers Johnson - Stomp (from).mp4', 'Brothers Johnson', 'Stomp (from)'],
  ])('%s', (name, artist, title) => {
    expect(parseArtistTitle(name)).toEqual({ artist, title });
  });

  test('keeps a leading bracket that is part of the title', () => {
    expect(
      parseArtistTitle("The Rolling Stones - (I Can't Get No) Satisfaction.mp4"),
    ).toEqual({
      artist: 'The Rolling Stones',
      title: "(I Can't Get No) Satisfaction",
    });
  });

  test('returns null without a " - " to split on', () => {
    expect(
      parseArtistTitle('The Great Pretender (cover by David Nillson).mp4'),
    ).toBeNull();
  });

  test('returns null when nothing is left of either half', () => {
    expect(parseArtistTitle(' - Just A Title.mp4')).toBeNull();
    expect(parseArtistTitle('Just An Artist - (Official Video).mp4')).toBeNull();
  });

  test('works from a full path', () => {
    expect(
      parseArtistTitle('/Volumes/Plex/Music Videos/Normal/Beck - Loser.mp4'),
    ).toEqual({ artist: 'Beck', title: 'Loser' });
  });
});

describe('musicVideoFileKey', () => {
  test('is the lower-cased file name without its folder or extension', () => {
    expect(
      musicVideoFileKey('/Volumes/Plex/Music Videos/Normal/Beck - Loser.mp4'),
    ).toBe('beck - loser');
  });

  test('is the same wherever the file is mounted, so a moved library keeps its metadata', () => {
    expect(musicVideoFileKey('/mnt/media/Beck - Loser.mp4')).toBe(
      musicVideoFileKey('/Volumes/Plex/Music Videos/Normal/Beck - Loser.mp4'),
    );
  });

  test('ignores case and repeated spaces', () => {
    expect(musicVideoFileKey('BECK  -  LOSER.MP4')).toBe('beck - loser');
  });

  test('copes with Windows-style paths', () => {
    expect(musicVideoFileKey('C:\\Videos\\Beck - Loser.avi')).toBe('beck - loser');
  });
});

describe('looksLikeChristmas', () => {
  test.each([
    'Bing Crosby - White Christmas.mp4',
    "Wizzard - I Wish It Could Be Christmas Everyday.mp4",
    'Bo Selecta - Proper Crimbo.mp4',
    'Band Aid - Do They Know Its Xmas.mp4',
    'Harry Belafonte - Mary\'s Boy Child (Jingle Bells).mp4',
  ])('%s', (name) => {
    expect(looksLikeChristmas(name)).toBe(true);
  });

  test.each([
    'Madonna - Holiday.mp4',
    'Beck - Loser.mp4',
    'Santana - Smooth.mp4',
    'Noel Gallagher - Dream On.mp4',
  ])('%s is not', (name) => {
    expect(looksLikeChristmas(name)).toBe(false);
  });

  test('only the title counts, not the artist', () => {
    expect(looksLikeChristmas('Christmas - Some Song.mp4')).toBe(false);
  });
});
