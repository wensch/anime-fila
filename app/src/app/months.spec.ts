import { describe, expect, it } from 'vitest';
import {
  ALL_MONTHS,
  NO_SEASON,
  monthKeyOf,
  monthLabel,
  monthStart,
  monthsOf,
  parseSeasonTag,
  pickSeasonTag,
  seasonKeyOfDate,
  seasonLabel,
  seasonsBySeries,
  seasonOptions,
  seasonStart,
  seriesWatchedIn,
} from './months';
import { extractSeriesMeta } from './history';
import { Episode } from './models';

// Datas montadas no fuso do aparelho, para valer em qualquer fuso.
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString();

const ep = (
  id: string,
  sid: string,
  watched: string | null,
  over: Partial<Episode> = {},
): Episode => ({
  episodeId: id,
  seriesId: sid,
  seriesTitle: `Série ${sid}`,
  episodeTitle: null,
  episodeNumber: 1,
  coverUrl: null,
  watchedAt: watched,
  ...over,
});

describe('meses', () => {
  it('chave e rótulos do mês', () => {
    expect(monthKeyOf(at(2026, 11, 29))).toBe('2026-11');
    expect(monthKeyOf(at(2026, 1, 1, 0))).toBe('2026-01');
    expect(monthKeyOf(null)).toBeNull();
    expect(monthLabel('2026-11')).toBe('nov. 2026');
    expect(monthLabel('2026-03', true)).toBe('março de 2026');
    expect(monthStart('2026-11')).toBe(new Date(2026, 10, 1).getTime());
  });

  it('lista os meses com algo assistido, do mais recente ao mais antigo, com contagens', () => {
    const out = monthsOf([
      ep('1', 'A', at(2026, 9, 10)),
      ep('2', 'A', at(2026, 11, 2)),
      ep('3', 'B', at(2026, 11, 3)),
      ep('4', 'B', at(2026, 11, 20)),
      ep('5', 'C', null),
    ]);
    expect(out).toEqual([
      { key: '2026-11', animes: 2, episodes: 3 },
      { key: '2026-09', animes: 1, episodes: 1 },
    ]);
  });

  it('séries de um mês: a mais recente primeiro, com episódios vistos e capa do último', () => {
    const eps = [
      ep('1', 'A', at(2026, 11, 2), { coverUrl: 'a-velha', airedAt: at(2026, 10, 3) }),
      ep('2', 'A', at(2026, 11, 9), { coverUrl: 'a-nova', airedAt: at(2026, 10, 10) }),
      ep('3', 'B', at(2026, 11, 20), { coverUrl: 'b' }),
      ep('4', 'C', at(2026, 10, 15), { coverUrl: 'c' }), // outro mês
    ];
    const nov = seriesWatchedIn(eps, '2026-11');
    expect(nov.map((s) => s.seriesId)).toEqual(['B', 'A']);
    expect(nov[1]).toMatchObject({ episodes: 2, coverUrl: 'a-nova' });
    expect(nov[1].firstAired).toBe(at(2026, 10, 3)); // o lançamento mais antigo visto
    expect(seriesWatchedIn(eps, ALL_MONTHS).map((s) => s.seriesId)).toEqual(['B', 'A', 'C']);
    expect(seriesWatchedIn(eps, '2025-01')).toEqual([]);
  });
});

describe('temporadas', () => {
  it('estações do ano de anime', () => {
    expect(seasonKeyOfDate(at(2026, 1, 15))).toBe('winter-2026');
    expect(seasonKeyOfDate(at(2026, 3, 31))).toBe('winter-2026');
    expect(seasonKeyOfDate(at(2026, 4, 1, 0))).toBe('spring-2026');
    expect(seasonKeyOfDate(at(2026, 7, 10))).toBe('summer-2026');
    expect(seasonKeyOfDate(at(2026, 10, 3))).toBe('fall-2026');
    expect(seasonKeyOfDate(at(2026, 12, 31))).toBe('fall-2026');
    expect(seasonKeyOfDate(null)).toBeNull();
  });

  it('rótulos em português', () => {
    expect(seasonLabel('winter-2026')).toBe('Inverno 2026');
    expect(seasonLabel('spring-2025')).toBe('Primavera 2025');
    expect(seasonLabel('summer-2024')).toBe('Verão 2024');
    expect(seasonLabel('fall-2026')).toBe('Outono 2026');
    expect(seasonLabel(NO_SEASON)).toBe('Sem temporada');
  });

  it('etiquetas do catálogo: normaliza, aceita "autumn" e escolhe a mais recente', () => {
    expect(parseSeasonTag('Winter-2026')).toBe('winter-2026');
    expect(parseSeasonTag('autumn-2025')).toBe('fall-2025');
    expect(parseSeasonTag('inverno')).toBeNull();
    expect(parseSeasonTag(5)).toBeNull();
    expect(pickSeasonTag(['fall-2025', 'winter-2026', 'summer-2025', 'x'])).toBe('winter-2026');
    expect(pickSeasonTag(['spring-2026', 'winter-2026'])).toBe('spring-2026');
    expect(pickSeasonTag([])).toBeNull();
    expect(pickSeasonTag(undefined)).toBeNull();
  });

  it('anime que estreou no verão e continua no outono aparece nas duas temporadas', () => {
    const eps = [
      ep('a1', 'A', at(2026, 8, 5), { airedAt: at(2026, 8, 1) }),
      ep('a2', 'A', at(2026, 10, 12), { airedAt: at(2026, 10, 8) }),
      ep('b1', 'B', at(2026, 10, 9), { airedAt: at(2026, 10, 7) }),
    ];
    const m = seasonsBySeries(eps, {});
    expect([...m.get('A')!].sort()).toEqual(['fall-2026', 'summer-2026']);
    expect([...m.get('B')!]).toEqual(['fall-2026']);
  });

  it('maratona de série antiga não entra na temporada em que foi vista', () => {
    const eps = [ep('o1', 'O', at(2026, 11, 3), { airedAt: at(2019, 4, 6) })];
    expect([...seasonsBySeries(eps, {}).get('O')!]).toEqual(['spring-2019']);
  });

  it('episódio atrasado visto agora conta se o catálogo diz que a série passa na temporada', () => {
    const eps = [ep('c1', 'C', at(2026, 11, 3), { airedAt: at(2026, 8, 20) })];
    const meta = { C: { season: 'fall-2026', tags: ['summer-2026', 'fall-2026'], genres: [] } };
    expect([...seasonsBySeries(eps, meta).get('C')!].sort()).toEqual(['fall-2026', 'summer-2026']);
  });

  it('sem data de lançamento vale o catálogo; sem nada fica sem temporada', () => {
    const eps = [ep('d1', 'D', at(2026, 11, 3)), ep('e1', 'E', at(2026, 11, 3))];
    const m = seasonsBySeries(eps, { D: { season: 'winter-2026', genres: [] } });
    expect([...m.get('D')!]).toEqual(['winter-2026']);
    expect(m.get('E')!.size).toBe(0);
  });

  it('início de cada temporada', () => {
    expect(seasonStart('winter-2026')).toBe(new Date(2026, 0, 1).getTime());
    expect(seasonStart('spring-2026')).toBe(new Date(2026, 3, 1).getTime());
    expect(seasonStart('summer-2026')).toBe(new Date(2026, 6, 1).getTime());
    expect(seasonStart('fall-2026')).toBe(new Date(2026, 9, 1).getTime());
    expect(seasonStart('autumn-2025')).toBe(new Date(2025, 9, 1).getTime());
    expect(seasonStart('?')).toBe(0);
  });

  it('opções do filtro: mais recente primeiro, contagem, "Sem temporada" no fim', () => {
    const out = seasonOptions([
      { seasons: new Set(['winter-2026']) },
      { seasons: new Set(['fall-2025', 'winter-2026']) },
      { seasons: new Set(['winter-2026']) },
      { seasons: new Set<string>() },
    ]);
    expect(out).toEqual([
      { key: 'winter-2026', label: 'Inverno 2026', animes: 3 },
      { key: 'fall-2025', label: 'Outono 2025', animes: 1 },
      { key: NO_SEASON, label: 'Sem temporada', animes: 1 },
    ]);
    expect(seasonOptions([{ seasons: new Set<string>() }, { seasons: new Set<string>() }])).toEqual(
      [],
    ); // nada a filtrar
    expect(seasonOptions([])).toEqual([]);
  });
});

describe('metadados do catálogo', () => {
  it('lê temporada e gêneros; campos ausentes não quebram', () => {
    const out = extractSeriesMeta({
      data: [
        {
          id: 'A',
          series_metadata: {
            season_tags: ['winter-2026'],
            tenant_categories: ['Ação', 'Fantasia', 5],
          },
        },
        { id: 'B', series_metadata: {} },
        { id: 'C' },
        { series_metadata: { season_tags: ['fall-2026'] } },
      ],
    });
    expect(out).toEqual({
      A: { season: 'winter-2026', tags: ['winter-2026'], genres: ['Ação', 'Fantasia'] },
      B: { season: null, tags: [], genres: [] },
      C: { season: null, tags: [], genres: [] },
    });
    expect(extractSeriesMeta(null)).toEqual({});
  });
});
