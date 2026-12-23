import { describe, expect, it } from 'vitest';
import { Episode } from './models';
import { RADAR_MAX, radarRows, radarUrl } from './radar';

const ep = (p: Partial<Episode>): Episode => ({
  episodeId: 'E1',
  seriesId: 'GABC',
  seriesTitle: 'Frieren',
  episodeTitle: null,
  episodeNumber: 1,
  coverUrl: null,
  watchedAt: '2026-12-01T10:00:00Z',
  progress: 1,
  seasonNumber: 1,
  ...p,
});

describe('radarRows', () => {
  it('junta por temporada, com o maior episódio terminado', () => {
    const rows = radarRows([
      ep({ episodeId: 'a', episodeNumber: 1 }),
      ep({ episodeId: 'b', episodeNumber: 2, watchedAt: '2026-12-02T10:00:00Z' }),
      ep({ episodeId: 'b-dub', episodeNumber: 2 }),
      ep({ episodeId: 'c', episodeNumber: 3, progress: 0.4 }),
      ep({ episodeId: 'd', episodeNumber: 29, seasonNumber: 2, watchedAt: '2026-11-01T10:00:00Z' }),
    ]);
    expect(rows).toEqual([
      ['GABC', 'Frieren', 1, 2, 2, Date.parse('2026-12-02T10:00:00Z')],
      ['GABC', 'Frieren', 2, 29, 1, Date.parse('2026-11-01T10:00:00Z')],
    ]);
  });

  it('não passa do limite e fica com o mais recente', () => {
    const many = Array.from({ length: RADAR_MAX + 50 }, (_, i) =>
      ep({ seriesId: `S${i}`, watchedAt: new Date(i * 1e9).toISOString() }),
    );
    const rows = radarRows(many);
    expect(rows).toHaveLength(RADAR_MAX);
    expect(rows[0][0]).toBe(`S${RADAR_MAX + 49}`);
  });
});

describe('radarUrl', () => {
  it('os dados vão depois do # e voltam iguais, com acento', () => {
    const url = radarUrl([ep({ seriesTitle: 'Herói é ótimo' })])!;
    expect(url.startsWith('https://catalogo.mawen.app/crunchysync#d=')).toBe(true);
    const b64 = url.split('#d=')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    expect(JSON.parse(json)).toMatchObject({
      v: 1,
      s: [['GABC', 'Herói é ótimo', 1, 1, 1, Date.parse('2026-12-01T10:00:00Z')]],
    });
  });

  it('sem nada terminado não há o que enviar', () => {
    expect(radarUrl([ep({ progress: 0.2 })])).toBeNull();
  });
});
