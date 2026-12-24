import { isWatched } from './history';
import { Episode } from './models';

/** O catálogo de animes que recebe o que foi visto (repositório addiction-catalog). */
export const RADAR_CONNECT_URL = 'https://catalogo.mawen.app/conectar-app';
/** Onde a pessoa resolve as séries que o Radar não reconheceu. */
export const RADAR_DOUBTS_URL = 'https://catalogo.mawen.app/importar';
/** Limite de temporadas por envio: as mais recentes bastam, o resto já foi. */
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
 * O que vai para o Radar, em base64url de {"v":1,"s":[...]}; null se não há episódio terminado.
 * Nada de conta, e-mail ou sessão da Crunchyroll entra aqui.
 */
export function radarData(episodes: Episode[]): string | null {
  const s = radarRows(episodes);
  if (s.length === 0) return null;
  const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, s }));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Link com que o Radar devolve a autorização: crunchysync://radar?t=<código>. */
export function parseRadarLink(url: string | null | undefined): string | null {
  return /^crunchysync:\/\/radar\/?\?t=([A-Za-z0-9_-]{40,60})$/.exec(url ?? '')?.[1] ?? null;
}

/** Um pedido vale por pouco tempo: o Android entrega o mesmo link de novo ao reabrir o app. */
const SYNC_TTL_MS = 2 * 60_000;

/** Pedido do botão "Buscar da Crunchyroll" do Radar: crunchysync://sync?n=<hora em ms>. */
export function parseSyncLink(url: string | null | undefined, now = Date.now()): number | null {
  const n = Number(/^crunchysync:\/\/sync\/?\?n=(\d{13})$/.exec(url ?? '')?.[1] ?? NaN);
  return Number.isFinite(n) && Math.abs(now - n) < SYNC_TTL_MS ? n : null;
}
