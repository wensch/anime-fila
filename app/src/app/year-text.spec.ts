import { describe, expect, it } from 'vitest';
import { Episode } from './models';
import { buildYearText, recapYear } from './year-text';

const ep = (p: Partial<Episode>): Episode => ({
  episodeId: 'e',
  seriesId: 'A',
  seriesTitle: 'Frieren',
  episodeTitle: null,
  episodeNumber: 1,
  coverUrl: null,
  watchedAt: new Date(2026, 2, 5, 23, 7).toISOString(),
  progress: 1,
  seasonNumber: 1,
  ...p,
});

describe('recapYear', () => {
  it('em janeiro vale o ano que acabou; no resto, o atual', () => {
    expect(recapYear(new Date(2027, 0, 1))).toBe(2026);
    expect(recapYear(new Date(2026, 11, 31))).toBe(2026);
  });
});

describe('buildYearText', () => {
  it('uma linha por temporada, episódios em ordem, com dia, hora e o que ficou pela metade', () => {
    const out = buildYearText(
      [
        ep({
          episodeNumber: 2,
          watchedAt: new Date(2026, 2, 6, 0, 30).toISOString(),
          progress: 0.4,
        }),
        ep({}),
        ep({ seasonNumber: 2, watchedAt: new Date(2026, 5, 1, 9, 0).toISOString() }),
        ep({ seriesId: 'B', seriesTitle: ' Dan\n dadan ', episodeNumber: null, progress: null }),
      ],
      2026,
      Date.UTC(2023, 9, 4),
    );
    expect(out.animes).toBe(2);
    expect(out.episodes).toBe(4);
    expect(out.text).toBe(
      '# CrunchySync 2026\nhistórico desde 2023-10-04 · 2 animes · 4 episódios\n\n' +
        'Frieren | T1 | 1@0305-2307 2@0306-0030(40%)\nDan dadan | T1 | ?@0305-2307\nFrieren | T2 | 1@0601-0900\n',
    );
  });

  it('deixa de fora outros anos e o que não tem data', () => {
    const out = buildYearText(
      [
        ep({ watchedAt: new Date(2025, 11, 31, 23, 59).toISOString() }),
        ep({ watchedAt: null }),
        ep({ watchedAt: new Date(2026, 0, 1, 0, 0).toISOString() }),
      ],
      2026,
      null,
    );
    expect(out.episodes).toBe(1);
  });
});
