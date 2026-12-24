import { describe, expect, it } from 'vitest';
import { Episode } from './models';
import { RADAR_MAX, parseRadarLink, parseSyncLink, radarData, radarRows } from './radar';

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

describe('radarData', () => {
  it('volta igual, com acento', () => {
    const b64 = radarData([ep({ seriesTitle: 'Herói é ótimo' })])!
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    const json = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    expect(JSON.parse(json)).toMatchObject({
      v: 1,
      s: [['GABC', 'Herói é ótimo', 1, 1, 1, Date.parse('2026-12-01T10:00:00Z')]],
    });
  });

  it('sem nada terminado não há o que enviar', () => {
    expect(radarData([ep({ progress: 0.2 })])).toBeNull();
  });
});

describe('parseRadarLink', () => {
  const code = 'a'.repeat(43);
  it('só aceita o link do Radar com um código válido', () => {
    expect(parseRadarLink(`crunchysync://radar?t=${code}`)).toBe(code);
    expect(parseRadarLink(`crunchysync://series/${code}`)).toBeNull();
    expect(parseRadarLink(`crunchysync://radar?t=${code}&x=1`)).toBeNull();
    expect(parseRadarLink('crunchysync://radar?t=curto')).toBeNull();
    expect(parseRadarLink(null)).toBeNull();
  });
});

describe('parseSyncLink', () => {
  const now = 1_798_076_000_000;
  it('aceita só um pedido recente do botão do Radar', () => {
    expect(parseSyncLink(`crunchysync://sync?n=${now - 5_000}`, now)).toBe(now - 5_000);
    expect(parseSyncLink(`crunchysync://sync?n=${now - 10 * 60_000}`, now)).toBeNull();
    expect(parseSyncLink('crunchysync://sync', now)).toBeNull();
    expect(parseSyncLink('crunchysync://series/G1', now)).toBeNull();
    expect(parseSyncLink(null, now)).toBeNull();
  });
});
