import { describe, expect, test } from 'vitest';
import {
  parseGenreTag,
  parseYearTag,
  readFileTags,
  tagsFromFormatTags,
  yearFromFileName,
} from './musicVideoTags.ts';

describe('parseGenreTag', () => {
  test('splits several genres on semicolons', () => {
    expect(parseGenreTag('Pop; R&B')).toEqual(['Pop', 'R&B']);
    expect(parseGenreTag('Soul; Pop')).toEqual(['Soul', 'Pop']);
  });

  test('a single genre is one entry', () => {
    expect(parseGenreTag('Alternative')).toEqual(['Alternative']);
  });

  test('a label with punctuation of its own is not split', () => {
    expect(parseGenreTag('Rock & Roll')).toEqual(['Rock & Roll']);
    expect(parseGenreTag('R&B')).toEqual(['R&B']);
  });

  test('ignores blanks and repeats (in any case)', () => {
    expect(parseGenreTag(' Pop ;; pop ; Rock; ')).toEqual(['Pop', 'Rock']);
  });

  test('nothing in, nothing out', () => {
    expect(parseGenreTag(undefined)).toEqual([]);
    expect(parseGenreTag('')).toEqual([]);
    expect(parseGenreTag('   ')).toEqual([]);
  });
});

describe('parseYearTag', () => {
  test('a bare year', () => {
    expect(parseYearTag('1997')).toBe(1997);
  });

  test('the year of a full date', () => {
    expect(parseYearTag('2002:05:13 00:00:00')).toBe(2002);
    expect(parseYearTag('2002-05-13')).toBe(2002);
  });

  test('anything else is no year', () => {
    expect(parseYearTag(undefined)).toBeNull();
    expect(parseYearTag('')).toBeNull();
    expect(parseYearTag('unknown')).toBeNull();
    expect(parseYearTag('97')).toBeNull();
    expect(parseYearTag('19970')).toBeNull();
  });

  test('a placeholder is not a year', () => {
    expect(parseYearTag('1900')).toBeNull();
    expect(parseYearTag('0000')).toBeNull();
    expect(parseYearTag('9999')).toBeNull();
  });
});

describe('yearFromFileName', () => {
  test('the year at the end of the name', () => {
    expect(yearFromFileName('Radiohead - Karma Police - 1997.mp4')).toBe(1997);
    expect(
      yearFromFileName('/Volumes/Plex/Music Videos/Normal/Blur - Country House - 1995.mp4'),
    ).toBe(1995);
  });

  test('a duplicate marker does not hide it', () => {
    expect(
      yearFromFileName('The Steve Miller Band - Fly Like an Eagle - 1974 (DUPLICATE).mp4'),
    ).toBe(1974);
    expect(yearFromFileName('Take That - Back for Good - 1995 (DUPLICATE2).mp4')).toBe(1995);
  });

  test('a year elsewhere in the name is not the song\'s year', () => {
    expect(
      yearFromFileName('Olivia Newton John - Live in Concert (Live - 1982) - 1982.mp4'),
    ).toBe(1982);
    expect(yearFromFileName('Olivia Newton John - Live in Concert (Live - 1982).mp4')).toBeNull();
    expect(yearFromFileName('HSCC - Turn Your Love Around.mp4')).toBeNull();
  });
});

describe('tagsFromFormatTags', () => {
  test("a file as the converter wrote it", () => {
    expect(
      tagsFromFormatTags(
        {
          title: "Independent Women Part I",
          artist: "Destiny's Child",
          genre: 'Pop; R&B',
          date: '2000',
          IS_LIVE: '0',
          album_artist: "Destiny's Child",
        },
        "/x/Destiny's Child - Independent Women Part I - 2000.mp4",
      ),
    ).toEqual({
      artist: "Destiny's Child",
      title: 'Independent Women Part I',
      album: null,
      genres: ['Pop', 'R&B'],
      year: 2000,
      yearFrom: 'tag',
      live: false,
    });
  });

  test('tag names in any case; a live recording', () => {
    const tags = tagsFromFormatTags(
      { Title: 'Live in Concert', ARTIST: 'Olivia Newton John', Genre: 'Pop', Date: '1982', is_live: '1' },
      '/x/a.mp4',
    );
    expect(tags.live).toBe(true);
    expect(tags.year).toBe(1982);
  });

  test('with no year tag, the year in the name is used, and says so', () => {
    const tags = tagsFromFormatTags(
      { title: 'T', artist: 'A', genre: 'Rock' },
      '/x/A - T - 1991.mp4',
    );
    expect(tags.year).toBe(1991);
    expect(tags.yearFrom).toBe('name');
  });

  test('the tag wins when it disagrees with the name', () => {
    const tags = tagsFromFormatTags(
      { title: 'T', artist: 'A', date: '1992' },
      '/x/A - T - 1991.mp4',
    );
    expect(tags.year).toBe(1992);
    expect(tags.yearFrom).toBe('tag');
  });

  test('an untagged file has nothing', () => {
    expect(tagsFromFormatTags(undefined, '/x/Aerosmith - Jaded.mp4')).toEqual({
      artist: null,
      title: null,
      album: null,
      genres: [],
      year: null,
      yearFrom: null,
      live: null,
    });
  });
});

describe('readFileTags', () => {
  test('reads ffprobe\'s output', async () => {
    const out = JSON.stringify({
      format: { tags: { title: 'Karma Police', artist: 'Radiohead', genre: 'Alternative', date: '1997' } },
    });
    const tags = await readFileTags('/x/Radiohead - Karma Police - 1997.mp4', 'ffprobe', async () => out);
    expect(tags).toMatchObject({ artist: 'Radiohead', genres: ['Alternative'], year: 1997 });
  });

  test('a file with no tags at all is readable, and has none', async () => {
    const tags = await readFileTags('/x/a.mp4', 'ffprobe', async () => '{"format":{}}');
    expect(tags.genres).toEqual([]);
    expect(tags.artist).toBeNull();
  });

  test('a file ffprobe cannot read rejects, so it can be tried again', async () => {
    await expect(
      readFileTags('/x/a.mp4', 'ffprobe', async () => {
        throw new Error('Invalid data');
      }),
    ).rejects.toThrow('Invalid data');
  });
});
