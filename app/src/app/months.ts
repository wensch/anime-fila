import { Episode, SeriesMeta } from './models';

const SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const LONG = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

/** Chave de "todos os meses" no seletor. */
export const ALL_MONTHS = 'all';
/** Chave das séries sem temporada conhecida no filtro de temporada. */
export const NO_SEASON = '?';

const time = (iso: string | null | undefined): number => {
  const t = Date.parse(iso ?? '');
  return Number.isNaN(t) ? 0 : t;
};

/** Mês (no horário do aparelho) de uma data ISO, no formato "2026-11"; null sem data. */
export function monthKeyOf(iso: string | null | undefined): string | null {
  const t = time(iso);
  if (t === 0) return null;
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** "2026-11" -> "nov. 2026" (curto) ou "novembro de 2026" (longo). */
export function monthLabel(key: string, long = false): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m) return key;
  const idx = Number(m[2]) - 1;
  return long ? `${LONG[idx]} de ${m[1]}` : `${SHORT[idx]}. ${m[1]}`;
}

/** Primeiro instante do mês (ms, horário do aparelho). */
export function monthStart(key: string): number {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, 1).getTime() : 0;
}

export interface MonthInfo {
  key: string;
  /** Quantos animes (séries) foram vistos no mês. */
  animes: number;
  episodes: number;
}

/** Meses em que houve algo assistido, do mais recente para o mais antigo. */
export function monthsOf(episodes: Episode[]): MonthInfo[] {
  const map = new Map<string, { series: Set<string>; episodes: number }>();
  for (const e of episodes) {
    const k = monthKeyOf(e.watchedAt);
    if (!k) continue;
    let m = map.get(k);
    if (!m) map.set(k, (m = { series: new Set(), episodes: 0 }));
    m.series.add(e.seriesId);
    m.episodes += 1;
  }
  return [...map.entries()]
    .map(([key, v]) => ({ key, animes: v.series.size, episodes: v.episodes }))
    .sort((a, b) => b.key.localeCompare(a.key));
}

export interface MonthSeries {
  seriesId: string;
  title: string;
  coverUrl: string | null;
  /** Episódios vistos no período. */
  episodes: number;
  lastWatchedAt: string | null;
  /** Lançamento mais antigo entre os episódios vistos no período (para deduzir a temporada). */
  firstAired: string | null;
}

/** Séries assistidas num mês ("2026-11") ou em todo o histórico ("all"), a mais recente primeiro. */
export function seriesWatchedIn(episodes: Episode[], month: string): MonthSeries[] {
  const map = new Map<string, MonthSeries>();
  for (const e of episodes) {
    if (month !== ALL_MONTHS && monthKeyOf(e.watchedAt) !== month) continue;
    let s = map.get(e.seriesId);
    if (!s) {
      s = {
        seriesId: e.seriesId,
        title: e.seriesTitle,
        coverUrl: null,
        episodes: 0,
        lastWatchedAt: null,
        firstAired: null,
      };
      map.set(e.seriesId, s);
    }
    s.episodes += 1;
    if (time(e.watchedAt) >= time(s.lastWatchedAt)) {
      s.lastWatchedAt = e.watchedAt;
      if (e.coverUrl) s.coverUrl = e.coverUrl;
    } else if (!s.coverUrl && e.coverUrl) {
      s.coverUrl = e.coverUrl;
    }
    const aired = time(e.airedAt);
    if (aired !== 0 && (s.firstAired === null || aired < time(s.firstAired)))
      s.firstAired = e.airedAt ?? null;
  }
  return [...map.values()].sort((a, b) => time(b.lastWatchedAt) - time(a.lastWatchedAt));
}

// ---- temporadas de anime: inverno (jan–mar), primavera (abr–jun), verão (jul–set), outono (out–dez) ----

const SEASONS = ['winter', 'spring', 'summer', 'fall'] as const;
const SEASON_LABEL: Record<(typeof SEASONS)[number], string> = {
  winter: 'Inverno',
  spring: 'Primavera',
  summer: 'Verão',
  fall: 'Outono',
};

/** Temporada de uma data, no formato da Crunchyroll ("winter-2026"); null sem data. */
export function seasonKeyOfDate(iso: string | null | undefined): string | null {
  const t = time(iso);
  if (t === 0) return null;
  const d = new Date(t);
  return `${SEASONS[Math.floor(d.getMonth() / 3)]}-${d.getFullYear()}`;
}

const SEASON_RE = /^(winter|spring|summer|fall|autumn)-(\d{4})$/;

/** Normaliza uma etiqueta de temporada ("Winter-2026", "autumn-2025"); null se não for uma. */
export function parseSeasonTag(tag: unknown): string | null {
  if (typeof tag !== 'string') return null;
  const m = SEASON_RE.exec(tag.trim().toLowerCase());
  return m ? `${m[1] === 'autumn' ? 'fall' : m[1]}-${m[2]}` : null;
}

/** Primeiro instante da temporada ("fall-2026" -> 1/out/2026, horário do aparelho); 0 se inválida. */
export function seasonStart(key: string): number {
  const m = SEASON_RE.exec(key);
  if (!m) return 0;
  const name = m[1] === 'autumn' ? 'fall' : m[1];
  return new Date(Number(m[2]), SEASONS.indexOf(name as never) * 3, 1).getTime();
}

/** Valor para ordenar temporadas no tempo (ano e estação). */
export function seasonOrder(key: string): number {
  const m = SEASON_RE.exec(key);
  return m ? Number(m[2]) * 4 + SEASONS.indexOf((m[1] === 'autumn' ? 'fall' : m[1]) as never) : 0;
}

/** Entre várias etiquetas, a temporada mais recente; null se nenhuma servir. */
export function pickSeasonTag(tags: unknown): string | null {
  if (!Array.isArray(tags)) return null;
  const valid = tags.map(parseSeasonTag).filter((t): t is string => t !== null);
  return valid.sort((a, b) => seasonOrder(b) - seasonOrder(a))[0] ?? null;
}

/** "winter-2026" -> "Inverno 2026". */
export function seasonLabel(key: string): string {
  if (key === NO_SEASON) return 'Sem temporada';
  const m = SEASON_RE.exec(key);
  return m
    ? `${SEASON_LABEL[(m[1] === 'autumn' ? 'fall' : m[1]) as (typeof SEASONS)[number]]} ${m[2]}`
    : key;
}

/** Temporada da série: a informada pelo catálogo; senão, a do lançamento mais antigo que você viu. */
export function seasonOfSeries(
  s: Pick<MonthSeries, 'firstAired'>,
  meta: SeriesMeta | undefined,
): string | null {
  return meta?.season ?? seasonKeyOfDate(s.firstAired);
}

export interface SeasonOption {
  key: string;
  label: string;
  animes: number;
}

/**
 * Temporadas presentes na lista, a mais recente primeiro, e "Sem temporada" no fim quando há séries
 * sem essa informação. Vazio se nenhuma série tem temporada (então o filtro nem aparece).
 */
export function seasonOptions(items: { season: string | null }[]): SeasonOption[] {
  const counts = new Map<string, number>();
  let none = 0;
  for (const i of items) {
    if (i.season === null) none++;
    else counts.set(i.season, (counts.get(i.season) ?? 0) + 1);
  }
  if (counts.size === 0) return [];
  const out = [...counts.entries()]
    .sort((a, b) => seasonOrder(b[0]) - seasonOrder(a[0]))
    .map(([key, animes]) => ({ key, label: seasonLabel(key), animes }));
  if (none > 0) out.push({ key: NO_SEASON, label: seasonLabel(NO_SEASON), animes: none });
  return out;
}
