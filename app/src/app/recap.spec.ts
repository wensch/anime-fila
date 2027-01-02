import { describe, expect, it } from 'vitest';
import { Episode } from './models';
import { buildRecap, favoritePeriod, longTime } from './recap';
import { recapSlides } from './recap-slides';

let n = 0;
const ep = (p: Partial<Episode> & { at?: Date }): Episode => ({
  episodeId: `e${n++}`,
  seriesId: 'A',
  seriesTitle: 'Frieren',
  episodeTitle: null,
  episodeNumber: 1,
  coverUrl: null,
  watchedAt: (p.at ?? new Date(2026, 2, 5, 23, 7)).toISOString(),
  progress: 1,
  durationMs: 24 * 60_000,
  ...p,
});
const NOW = new Date(2027, 0, 2).getTime();
const build = (eps: Episode[], capped = false) => buildRecap(eps, {}, {}, 2026, capped, NOW);

describe('buildRecap', () => {
  it('conta só episódio terminado no ano; o tempo inclui o que ficou pela metade', () => {
    const r = build([
      ep({}),
      ep({ progress: 0.5 }),
      ep({ seriesId: 'B', seriesTitle: 'Dandadan', progress: 0.1 }),
      ep({ at: new Date(2025, 11, 31, 23, 59) }),
      ep({ at: new Date(2027, 0, 1, 0, 0) }),
      ep({ watchedAt: null }),
    ]);
    expect(r.episodes).toBe(1);
    expect(r.series.map((s) => s.title)).toEqual(['Frieren']);
    expect(r.minutes).toBe(38); // 24 + 12 + 2,4
  });

  it('episódio sem duração entra pela média; sem nenhuma duração não inventa horas', () => {
    expect(build([ep({}), ep({ durationMs: null })]).minutes).toBe(48);
    expect(build([ep({ durationMs: null })]).minutes).toBeNull();
  });

  it('ordena os animes pelos episódios e soma os gêneros sem repetir idioma', () => {
    const r = buildRecap(
      [ep({}), ep({ seriesId: 'B', seriesTitle: 'Dandadan' }), ep({ seriesId: 'B' })],
      {
        A: { season: null, genres: ['Action', 'Fantasy'] },
        B: { season: null, genres: ['Ação', 'action', 'Comedy'] },
      },
      { B: 'https://img/b' },
      2026,
      false,
      NOW,
    );
    expect(r.series[0]).toMatchObject({ seriesId: 'B', episodes: 2, coverUrl: 'https://img/b' });
    expect(r.genres[0]).toEqual({ name: 'Ação', animes: 2 });
    expect(r.genres).toHaveLength(3);
  });

  it('acha o dia da maratona e a maior sequência de dias', () => {
    const r = build([
      ep({ at: new Date(2026, 1, 28, 20) }),
      ep({ at: new Date(2026, 2, 1, 20) }),
      ep({ at: new Date(2026, 2, 2, 20) }),
      ep({ at: new Date(2026, 5, 10, 10) }),
      ep({ at: new Date(2026, 5, 10, 11), seriesId: 'B', seriesTitle: 'Dandadan' }),
      ep({ at: new Date(2026, 5, 10, 12), seriesId: 'B', seriesTitle: 'Dandadan' }),
    ]);
    expect(r.streak).toBe(3);
    expect(r.bestDay).toMatchObject({ episodes: 3, titles: ['Dandadan', 'Frieren'] });
  });

  it('avisa quando a Crunchyroll não entregou o ano inteiro', () => {
    const from = new Date(2026, 2, 5, 23, 7);
    expect(build([ep({ at: from })], true).partialFrom).toBe(from.getTime());
    expect(build([ep({ at: from })], false).partialFrom).toBeNull(); // começou a ver em março
    expect(build([ep({ at: new Date(2026, 0, 4) })], true).partialFrom).toBeNull();
    expect(build([ep({}), ep({ at: new Date(2025, 5, 1) })], true).partialFrom).toBeNull();
  });
});

describe('textos do recap', () => {
  it('período favorito e tempo por extenso', () => {
    const h = Array<number>(24).fill(0);
    h[2] = 5;
    h[20] = 3;
    expect(favoritePeriod(h)).toMatchObject({ name: 'madrugada', episodes: 5 });
    expect(longTime(60)).toBe('1 hora');
    expect(longTime(25 * 60)).toBe('1 dia e 1 hora');
    expect(longTime(48 * 60)).toBe('2 dias');
  });

  it('pula a tela que não tem dado e descreve cada uma em texto', () => {
    const r = build([ep({ durationMs: null })]);
    const ids = recapSlides(r).map((s) => s.id);
    expect(ids).toEqual(['capa', 'animes', 'tempo', 'mais-visto', 'resumo']);
    const ten = build(Array.from({ length: 10 }, () => ep({})));
    expect(recapSlides(ten).map((s) => s.id)).toEqual([
      'capa',
      'animes',
      'tempo',
      'mais-visto',
      'meses',
      'horario',
      'maratona',
      'resumo',
    ]);
    expect(recapSlides(r).every((s) => s.text.length > 0)).toBe(true);
    expect(recapSlides(build([]))).toEqual([]);
  });

  it('histórico incompleto avisa na capa, nos meses e no resumo', () => {
    const r = build(
      Array.from({ length: 10 }, () => ep({})),
      true,
    );
    const noted = recapSlides(r).filter(
      (s) => s.text.includes('5 de março') && s.id !== 'maratona',
    );
    expect(noted.map((s) => s.id)).toEqual(['capa', 'meses', 'resumo']);
  });

  it('usa o singular', () => {
    const text = recapSlides(build([ep({})]))
      .map((s) => s.text)
      .join('\n');
    expect(text).not.toMatch(/\b1 (animes|episódios|horas|dias)\b/);
  });
});
