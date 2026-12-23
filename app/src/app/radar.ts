import { isWatched } from './history';
import { Episode } from './models';

/** O catálogo de animes que recebe o que foi visto (repositório addiction-catalog). */
export const RADAR_URL = 'https://catalogo.mawen.app/crunchysync';
/** Limite de temporadas por envio: mantém o endereço pequeno para o Android abrir. */
export const RADAR_MAX = 400;

type Row = [
  seriesId: string,
  title: string,
  season: number,
  episode: number,
  count: number,
  last: number,
];

/** Uma linha por temporada de cada série, só com episódios terminados; as mais recentes primeiro. */
export function radarRows(episodes: Episode[]): Row[] {
  const map = new Map<string, { row: Row; seen: Set<string> }>();
  for (const e of episodes) {
    if (!isWatched(e)) continue;
    const season = Math.max(1, Math.floor(e.seasonNumber ?? 1));
    const key = `${e.seriesId}/${season}`;
    const at = Date.parse(e.watchedAt ?? '') || 0;
    const cur = map.get(key) ?? {
      row: [e.seriesId, e.seriesTitle.trim().slice(0, 200), season, 0, 0, 0] as Row,
      seen: new Set<string>(),
    };
    // A versão dublada e a legendada do mesmo episódio têm ids diferentes: conta pelo número.
    cur.seen.add(e.episodeNumber === null ? e.episodeId : `n${e.episodeNumber}`);
    cur.row[3] = Math.max(cur.row[3], Math.floor(e.episodeNumber ?? 0));
    cur.row[4] = cur.seen.size;
    cur.row[5] = Math.max(cur.row[5], at);
    map.set(key, cur);
  }
  return [...map.values()]
    .map((v) => v.row)
    .sort((a, b) => b[5] - a[5])
    .slice(0, RADAR_MAX);
}

/**
 * Endereço que leva a lista para o Radar. Os dados vão depois do `#`: o navegador não os manda
 * para servidor nenhum. Nada de conta, e-mail ou sessão da Crunchyroll entra aqui.
 */
export function radarUrl(episodes: Episode[]): string | null {
  const s = radarRows(episodes);
  if (s.length === 0) return null;
  const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, s }));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  const data = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${RADAR_URL}#d=${data}`;
}
