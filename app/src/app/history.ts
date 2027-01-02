import { Episode, Series, SeriesMeta } from './models';
import { allSeasonTags, pickSeasonTag } from './months';
import type { NextState } from './queue';

/** Endereço de imagem aceito: só https (nada de http, file: ou javascript:). */
const httpsOnly = (u: unknown): u is string => typeof u === 'string' && /^https:\/\//i.test(u);

/** Maior imagem de `images.thumbnail` (array de arrays de {width, source}). */
export function pickLargestImage(images: any): string | null {
  const sets: any[][] = images?.thumbnail ?? images?.poster_tall ?? [];
  let best: { width?: number; source: string } | null = null;
  for (const variants of sets) {
    for (const img of variants ?? []) {
      if (httpsOnly(img?.source) && (!best || (img.width ?? 0) > (best.width ?? 0))) best = img;
    }
  }
  return best?.source ?? null;
}

/** Item bruto do watch-history da Crunchyroll -> Episode. Itens sem série (filmes) viram null. */
export function normalizeHistoryItem(raw: any): Episode | null {
  const panel = raw?.panel ?? {};
  const meta = panel.episode_metadata ?? {};
  const episodeId = panel.id ?? raw?.id;
  if (!episodeId || !meta.series_id) return null;
  const num = Number(meta.episode_number ?? meta.episode);
  return {
    episodeId,
    seriesId: meta.series_id,
    seriesTitle: meta.series_title ?? panel.title ?? 'Sem título',
    episodeTitle: panel.title ?? null,
    episodeNumber: Number.isFinite(num) ? num : null,
    coverUrl: pickLargestImage(panel.images),
    watchedAt: raw?.date_played ?? null,
    airedAt:
      meta.episode_air_date ?? meta.premium_available_date ?? meta.availability_starts ?? null,
    progress: progressOf(raw, meta),
    durationMs: Number(meta.duration_ms) > 0 ? Number(meta.duration_ms) : null,
    seasonId: meta.season_id ?? null,
    seasonNumber: numOrNull(meta.season_number),
    sequence: numOrNull(meta.sequence_number),
  };
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Fração assistida (0..1) a partir de `playhead` (s) e da duração; null se não der para saber. */
function progressOf(raw: any, meta: any): number | null {
  if (raw?.fully_watched === true) return 1;
  const played = Number(raw?.playhead);
  const total = Number(meta?.duration_ms) / 1000;
  if (!Number.isFinite(played) || !Number.isFinite(total) || total <= 0) return null;
  return Math.max(0, Math.min(1, played / total));
}

const time = (iso: string | null | undefined): number => {
  const t = Date.parse(iso ?? '');
  return Number.isNaN(t) ? 0 : t;
};

/** reduce() por series_id: uma entrada por série, mais recentes primeiro. */
export function groupBySeries(episodes: Episode[]): Series[] {
  const map = episodes.reduce((acc, ep) => {
    let s = acc.get(ep.seriesId);
    if (!s) {
      s = {
        seriesId: ep.seriesId,
        title: ep.seriesTitle,
        coverUrl: ep.coverUrl,
        episodeCount: 0,
        lastWatchedAt: null,
        episodeIds: [],
      };
      acc.set(ep.seriesId, s);
    }
    s.episodeIds.push(ep.episodeId);
    s.episodeCount += 1;
    if (!s.coverUrl && ep.coverUrl) s.coverUrl = ep.coverUrl;
    if (time(ep.watchedAt) > time(s.lastWatchedAt)) {
      s.lastWatchedAt = ep.watchedAt;
      if (ep.coverUrl) s.coverUrl = ep.coverUrl;
    }
    return acc;
  }, new Map<string, Series>());
  return [...map.values()].sort((a, b) => time(b.lastWatchedAt) - time(a.lastWatchedAt));
}

export interface Filters {
  query: string;
  /** 'YYYY-MM-DD' (dia local) ou ''. */
  from: string;
  to: string;
  /** Só episódios: intervalo de número do episódio. */
  epMin: number | null;
  epMax: number | null;
  /** "Sem assistir há mais de N meses" (null = qualquer). Itens sem data ficam de fora. */
  olderThanMonths: number | null;
  /** Só episódios de uma série (usado ao abrir Episódios pelo card da série). */
  seriesId: string | null;
}

export const EMPTY_FILTERS: Filters = {
  query: '',
  from: '',
  to: '',
  epMin: null,
  epMax: null,
  olderThanMonths: null,
  seriesId: null,
};

/** Instante (ms) de N meses atrás; itens com data anterior a ele são "antigos". */
export function staleCutoff(now: number, months: number | null): number {
  if (months === null) return Infinity;
  const d = new Date(now);
  d.setMonth(d.getMonth() - months);
  return d.getTime();
}

function isStale(iso: string | null, cutoff: number): boolean {
  if (cutoff === Infinity) return true;
  const t = time(iso);
  return t !== 0 && t < cutoff;
}

function dayBounds(f: Filters): [number, number] {
  const parse = (s: string, end: boolean) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return end ? Infinity : -Infinity;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return end ? d.getTime() + 86_400_000 - 1 : d.getTime();
  };
  return [parse(f.from, false), parse(f.to, true)];
}

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

function inRange(iso: string | null, lo: number, hi: number): boolean {
  if (lo === -Infinity && hi === Infinity) return true;
  const t = time(iso);
  return t !== 0 && t >= lo && t <= hi;
}

export function filterEpisodes(episodes: Episode[], f: Filters, now = Date.now()): Episode[] {
  const q = norm(f.query.trim());
  const [lo, hi] = dayBounds(f);
  const cutoff = staleCutoff(now, f.olderThanMonths);
  const kept = episodes.filter((e) => {
    if (q && !norm(`${e.seriesTitle} ${e.episodeTitle ?? ''}`).includes(q)) return false;
    if (f.seriesId !== null && e.seriesId !== f.seriesId) return false;
    if (!inRange(e.watchedAt, lo, hi)) return false;
    if (!isStale(e.watchedAt, cutoff)) return false;
    if (f.epMin !== null && (e.episodeNumber === null || e.episodeNumber < f.epMin)) return false;
    if (f.epMax !== null && (e.episodeNumber === null || e.episodeNumber > f.epMax)) return false;
    return true;
  });
  // Mais recentes primeiro; sem data vai para o fim. sort() do JS é estável.
  return kept.sort((a, b) => time(b.watchedAt) - time(a.watchedAt));
}

export type SeriesSort = 'recent' | 'oldest' | 'title' | 'count';

export function filterSeries(
  series: Series[],
  f: Filters,
  sort: SeriesSort,
  now = Date.now(),
): Series[] {
  const q = norm(f.query.trim());
  const [lo, hi] = dayBounds(f);
  const cutoff = staleCutoff(now, f.olderThanMonths);
  const out = series.filter(
    (s) =>
      (!q || norm(s.title).includes(q)) &&
      inRange(s.lastWatchedAt, lo, hi) &&
      isStale(s.lastWatchedAt, cutoff),
  );
  const by: Record<SeriesSort, (a: Series, b: Series) => number> = {
    recent: (a, b) => time(b.lastWatchedAt) - time(a.lastWatchedAt),
    oldest: (a, b) => time(a.lastWatchedAt) - time(b.lastWatchedAt),
    title: (a, b) => a.title.localeCompare(b.title, 'pt-BR'),
    count: (a, b) => b.episodeCount - a.episodeCount,
  };
  return out.sort(by[sort]);
}

/**
 * Capa oficial da série a partir de `images` do CMS: prefere poster_wide (16:9, como o card),
 * depois poster_tall; entre os tamanhos, o menor com largura >= 640px (senão o maior).
 */
export function pickSeriesCover(images: any): string | null {
  for (const key of ['poster_wide', 'poster_tall']) {
    const flat: { width?: number; source?: string }[] = (images?.[key] ?? []).flat();
    const valid = flat.filter((i) => httpsOnly(i?.source));
    if (valid.length === 0) continue;
    const sorted = [...valid].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
    return (sorted.find((i) => (i.width ?? 0) >= 640) ?? sorted[sorted.length - 1]).source!;
  }
  return null;
}

/** Resposta de /cms/objects: itens do tipo série -> mapa seriesId -> URL da capa. */
export function extractSeriesCovers(body: any): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of body?.data ?? []) {
    const cover = item?.id ? pickSeriesCover(item.images) : null;
    if (cover) out[item.id] = cover;
  }
  return out;
}

/** Resposta de /cms/objects: temporada e gêneros de cada série (série sem os campos fica com null/[]). */
export function extractSeriesMeta(body: any): Record<string, SeriesMeta> {
  const out: Record<string, SeriesMeta> = {};
  for (const item of body?.data ?? []) {
    if (!item?.id) continue;
    const m = item.series_metadata ?? {};
    const genres: unknown[] = Array.isArray(m.tenant_categories) ? m.tenant_categories : [];
    out[item.id] = {
      season: pickSeasonTag(m.season_tags),
      tags: allSeasonTags(m.season_tags),
      genres: genres.filter((g): g is string => typeof g === 'string'),
    };
  }
  return out;
}

/** Episódios pertencentes às séries indicadas (ordem preservada). */
export function episodesOfSeries(episodes: Episode[], seriesIds: Iterable<string>): Episode[] {
  const ids = new Set(seriesIds);
  return episodes.filter((e) => ids.has(e.seriesId));
}

/** Data (ms) do episódio mais antigo que o app conhece; null se não há nenhum com data. */
export function coverageStart(episodes: Episode[]): number | null {
  let oldest: number | null = null;
  for (const e of episodes) {
    const t = time(e.watchedAt);
    if (t !== 0 && (oldest === null || t < oldest)) oldest = t;
  }
  return oldest;
}

/**
 * O app só enxerga o histórico até certa data (a Crunchyroll entrega uma janela dos episódios
 * mais recentes). Se o filtro pede algo mais antigo que isso, devolve a data (ms) até onde o app
 * enxerga, para avisar que séries mais antigas não aparecem. null = sem problema.
 */
export function coverageGap(
  episodes: Episode[],
  mayHaveMore: boolean,
  f: Filters,
  now = Date.now(),
): number | null {
  if (!mayHaveMore) return null;
  const start = coverageStart(episodes);
  if (start === null) return null;
  const wanted: number[] = [];
  if (f.olderThanMonths !== null) wanted.push(staleCutoff(now, f.olderThanMonths));
  const [lo] = dayBounds(f);
  if (lo !== -Infinity) wanted.push(lo);
  return wanted.some((w) => w < start) ? start : null;
}

/**
 * Junta o que a Crunchyroll devolveu agora (`fresh`) com o que o app já tinha guardado
 * (`archive`). A API só entrega os episódios mais recentes: os que saíram dessa janela continuam
 * guardados. Um guardado que é mais novo que o mais antigo do resultado atual e não veio nele foi
 * apagado em outro lugar e some. Sem `mayHaveMore`, o resultado atual é o histórico inteiro.
 */
export function mergeArchive(
  fresh: Episode[],
  archive: Episode[],
  mayHaveMore: boolean,
  limit: number,
): Episode[] {
  // Resposta vazia com histórico guardado: tratada como falha passageira, não como "apagou tudo".
  if (fresh.length === 0 && archive.length > 0) return archive;
  if (!mayHaveMore) return fresh;
  const have = new Set(fresh.map((e) => e.episodeId));
  const oldest = coverageStart(fresh) ?? Infinity;
  const kept = archive.filter(
    (e) => !have.has(e.episodeId) && time(e.watchedAt) !== 0 && time(e.watchedAt) < oldest,
  );
  const all = [...fresh, ...kept].sort((a, b) => time(b.watchedAt) - time(a.watchedAt));
  return all.slice(0, limit);
}

/** Versão enxuta para guardar no aparelho: a miniatura só no episódio mais recente de cada série. */
export function slimForStorage(episodes: Episode[]): Episode[] {
  const seen = new Set<string>();
  return episodes.map((e) => {
    if (seen.has(e.seriesId)) return e.coverUrl === null ? e : { ...e, coverUrl: null };
    seen.add(e.seriesId);
    return e;
  });
}

/** Um cartão do "Continuar assistindo": o episódio mais recente de cada série. */
export interface ContinueItem {
  seriesId: string;
  seriesTitle: string;
  episodeId: string;
  episodeNumber: number | null;
  episodeTitle: string | null;
  coverUrl: string | null;
  /** Lançamento do episódio (ISO) ou, sem essa informação, quando foi assistido. */
  releasedAt: string | null;
  /** true se `releasedAt` é o lançamento de verdade (e não a data em que foi assistido). */
  hasRelease: boolean;
  watchedAt: string | null;
  progress: number | null;
  /** true se este é o PRÓXIMO episódio (o que você viu já terminou); false = o que você parou. */
  isNext: boolean;
}

/** Um anime que você está assistindo agora (visto há pouco), com o próximo episódio se já saiu. */
export interface WatchingItem {
  seriesId: string;
  title: string;
  coverUrl: string | null;
  lastWatchedAt: string | null;
  /** Número do último episódio que você viu. */
  lastEpisode: number | null;
  /** Episódios vistos na janela. */
  recentCount: number;
  /** O próximo episódio já lançado (da fila "Continuar assistindo"), se houver. */
  next: ContinueItem | null;
}

/**
 * Animes que você está assistindo agora: os que têm episódio visto nos últimos `days` dias, o mais
 * recente primeiro. O próximo episódio vem da fila "Continuar assistindo" (só quando já foi lançado).
 */
export function watchingNow(
  episodes: Episode[],
  queue: ContinueItem[],
  now = Date.now(),
  days = 30,
): WatchingItem[] {
  const since = now - days * 86_400_000;
  const bySeries = new Map<string, WatchingItem>();
  const lastAt = new Map<string, number>();
  for (const e of episodes) {
    const t = time(e.watchedAt);
    if (t === 0 || t < since) continue;
    let item = bySeries.get(e.seriesId);
    if (!item) {
      item = {
        seriesId: e.seriesId,
        title: e.seriesTitle,
        coverUrl: null,
        lastWatchedAt: null,
        lastEpisode: null,
        recentCount: 0,
        next: queue.find((c) => c.seriesId === e.seriesId && c.isNext) ?? null,
      };
      bySeries.set(e.seriesId, item);
    }
    item.recentCount += 1;
    if (t >= (lastAt.get(e.seriesId) ?? 0)) {
      lastAt.set(e.seriesId, t);
      item.lastWatchedAt = e.watchedAt;
      item.lastEpisode = e.episodeNumber;
      item.title = e.seriesTitle;
      if (e.coverUrl) item.coverUrl = e.coverUrl;
    } else if (!item.coverUrl && e.coverUrl) {
      item.coverUrl = e.coverUrl;
    }
  }
  return [...bySeries.values()].sort((a, b) => time(b.lastWatchedAt) - time(a.lastWatchedAt));
}

/** Assistiu o episódio até o fim? Sem informação de progresso, conta como assistido. */
export function isWatched(e: Episode): boolean {
  return e.progress === null || e.progress === undefined || e.progress >= 0.9;
}

/** O episódio assistido mais recentemente de cada série. */
export function latestPerSeries(episodes: Episode[]): Episode[] {
  const latest = new Map<string, Episode>();
  for (const e of episodes) {
    const cur = latest.get(e.seriesId);
    if (!cur || time(e.watchedAt) > time(cur.watchedAt)) latest.set(e.seriesId, e);
  }
  return [...latest.values()].sort((a, b) => time(b.watchedAt) - time(a.watchedAt));
}

/**
 * Fila "continuar assistindo", como na Crunchyroll: um item por série (o episódio assistido mais
 * recentemente), ordenado pelo LANÇAMENTO do episódio, do mais novo para o mais antigo. Quando a
 * API não informa o lançamento, usa a data em que foi assistido.
 */
export function continueWatching(
  episodes: Episode[],
  limit = 20,
  next: Record<string, NextState> = {},
): ContinueItem[] {
  const items: ContinueItem[] = [];
  for (const e of latestPerSeries(episodes)) {
    const st = next[e.seriesId];
    if (isWatched(e) && st && st.forEpisodeId === e.episodeId) {
      // Já terminou esse episódio: o que vale é o próximo. Sem próximo lançado, sai da fila.
      if (st.next === null) continue;
      items.push({
        seriesId: e.seriesId,
        seriesTitle: e.seriesTitle,
        episodeId: st.next.episodeId,
        episodeNumber: st.next.number,
        episodeTitle: st.next.title,
        coverUrl: st.next.coverUrl ?? e.coverUrl,
        releasedAt: st.next.releasedAt,
        hasRelease: time(st.next.releasedAt) !== 0,
        watchedAt: e.watchedAt,
        progress: null,
        isNext: true,
      });
      continue;
    }
    const hasRelease = time(e.airedAt) !== 0;
    items.push({
      seriesId: e.seriesId,
      seriesTitle: e.seriesTitle,
      episodeId: e.episodeId,
      episodeNumber: e.episodeNumber,
      episodeTitle: e.episodeTitle,
      coverUrl: e.coverUrl,
      releasedAt: hasRelease ? (e.airedAt ?? null) : e.watchedAt,
      hasRelease,
      watchedAt: e.watchedAt,
      progress: e.progress ?? null,
      isNext: false,
    });
  }
  items.sort(
    (a, b) => time(b.releasedAt) - time(a.releasedAt) || time(b.watchedAt) - time(a.watchedAt),
  );
  return items.slice(0, limit);
}
