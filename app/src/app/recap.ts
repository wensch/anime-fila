import { coverageStart, isWatched } from './history';
import { Episode, SeriesMeta } from './models';

export interface RecapSeries {
  seriesId: string;
  title: string;
  coverUrl: string | null;
  /** Episódios terminados no ano. */
  episodes: number;
}

/** Os números do ano de quem usa o app. Tudo sai do histórico da Crunchyroll, no aparelho. */
export interface Recap {
  year: number;
  /** Quando o histórico conhecido começa depois do início do ano: a data (ms) em que ele começa. */
  partialFrom: number | null;
  /** O ano ainda não acabou. */
  ongoing: boolean;
  /** Animes com pelo menos um episódio terminado, o mais visto primeiro. */
  series: RecapSeries[];
  episodes: number;
  /** Minutos assistidos; null se a Crunchyroll não informou a duração de nenhum episódio. */
  minutes: number | null;
  genres: { name: string; animes: number }[];
  /** Episódios terminados em cada mês (0 = janeiro) e em cada hora do dia, no horário do aparelho. */
  byMonth: number[];
  byHour: number[];
  /** O dia com mais episódios. */
  bestDay: { at: number; episodes: number; titles: string[] } | null;
  /** A maior sequência de dias seguidos com episódio terminado. */
  streak: number;
}

/** O catálogo responde em português ou em inglês, conforme a série. */
const GENRES: Record<string, string> = {
  action: 'Ação',
  adventure: 'Aventura',
  comedy: 'Comédia',
  drama: 'Drama',
  fantasy: 'Fantasia',
  music: 'Música',
  romance: 'Romance',
  'sci-fi': 'Ficção científica',
  seinen: 'Seinen',
  shojo: 'Shoujo',
  shonen: 'Shounen',
  'slice of life': 'Cotidiano',
  sports: 'Esportes',
  supernatural: 'Sobrenatural',
  thriller: 'Suspense',
  horror: 'Terror',
  mystery: 'Mistério',
};

function genreName(raw: string): string {
  const s = raw.trim();
  return GENRES[s.toLowerCase()] ?? s.charAt(0).toUpperCase() + s.slice(1);
}

/** Dia do calendário local como número inteiro: dias vizinhos diferem em 1, mesmo no horário de verão. */
const dayNumber = (d: Date): number =>
  Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);

/** Folga do começo do ano: ver o primeiro anime só no dia 5 de janeiro não é falta de histórico. */
const SLACK_MS = 7 * 86_400_000;

/**
 * Monta o recap de um ano. Conta só o que dá para provar: episódio terminado, com data. O histórico
 * guarda a última vez que cada episódio foi visto, então rever um episódio não soma.
 * `capped`: a Crunchyroll pode ter mais histórico do que entregou.
 */
export function buildRecap(
  episodes: Episode[],
  meta: Record<string, SeriesMeta | undefined>,
  covers: Record<string, string>,
  year: number,
  capped: boolean,
  now = Date.now(),
): Recap {
  const series = new Map<string, RecapSeries>();
  const byMonth = Array<number>(12).fill(0);
  const byHour = Array<number>(24).fill(0);
  const days = new Map<number, { at: number; titles: Map<string, number> }>();
  let total = 0;
  const known: number[] = [];
  /** Parte vista (0..1) dos episódios sem duração: entram pela média dos outros. */
  let unknown = 0;
  let minutes = 0;

  for (const e of episodes) {
    const at = Date.parse(e.watchedAt ?? '');
    const d = new Date(at);
    if (Number.isNaN(at) || d.getFullYear() !== year) continue;
    // O tempo inclui o que ficou pela metade; a contagem, não.
    const part = isWatched(e) ? 1 : (e.progress ?? 1);
    if (e.durationMs) {
      known.push(e.durationMs / 60_000);
      minutes += (e.durationMs / 60_000) * part;
    } else unknown += part;
    if (!isWatched(e)) continue;

    total++;
    byMonth[d.getMonth()]++;
    byHour[d.getHours()]++;
    let s = series.get(e.seriesId);
    if (!s) {
      s = { seriesId: e.seriesId, title: e.seriesTitle, coverUrl: null, episodes: 0 };
      series.set(e.seriesId, s);
    }
    s.episodes++;
    s.coverUrl ??= covers[e.seriesId] ?? e.coverUrl;
    const key = dayNumber(d);
    let day = days.get(key);
    if (!day) days.set(key, (day = { at, titles: new Map() }));
    day.titles.set(e.seriesTitle, (day.titles.get(e.seriesTitle) ?? 0) + 1);
  }

  const genres = new Map<string, number>();
  for (const id of series.keys())
    for (const g of new Set((meta[id]?.genres ?? []).map(genreName)))
      genres.set(g, (genres.get(g) ?? 0) + 1);

  let bestDay: Recap['bestDay'] = null;
  let streak = 0;
  let run = 0;
  let prev = -Infinity;
  for (const [key, day] of [...days].sort((a, b) => a[0] - b[0])) {
    run = key === prev + 1 ? run + 1 : 1;
    prev = key;
    streak = Math.max(streak, run);
    const n = [...day.titles.values()].reduce((a, b) => a + b, 0);
    if (!bestDay || n > bestDay.episodes) {
      const titles = [...day.titles].sort((a, b) => b[1] - a[1]).map(([t]) => t);
      bestDay = { at: day.at, episodes: n, titles };
    }
  }

  const start = new Date(year, 0, 1).getTime();
  const from = coverageStart(episodes);
  const mean = known.length > 0 ? known.reduce((a, b) => a + b, 0) / known.length : null;
  return {
    year,
    partialFrom: capped && from !== null && from > start + SLACK_MS ? from : null,
    ongoing: now < new Date(year + 1, 0, 1).getTime(),
    series: [...series.values()].sort(
      (a, b) => b.episodes - a.episodes || a.title.localeCompare(b.title, 'pt-BR'),
    ),
    episodes: total,
    minutes: mean === null ? null : Math.round(minutes + unknown * mean),
    genres: [...genres]
      .map(([name, animes]) => ({ name, animes }))
      .sort((a, b) => b.animes - a.animes || a.name.localeCompare(b.name, 'pt-BR')),
    byMonth,
    byHour,
    bestDay,
    streak,
  };
}

export type Period = 'madrugada' | 'manhã' | 'tarde' | 'noite';
const PERIODS: { name: Period; from: number; to: number }[] = [
  { name: 'madrugada', from: 0, to: 5 },
  { name: 'manhã', from: 5, to: 12 },
  { name: 'tarde', from: 12, to: 18 },
  { name: 'noite', from: 18, to: 24 },
];

/** A parte do dia em que a pessoa mais termina episódios. */
export function favoritePeriod(byHour: number[]): {
  name: Period;
  from: number;
  to: number;
  episodes: number;
} {
  return PERIODS.map((p) => ({
    ...p,
    episodes: byHour.slice(p.from, p.to).reduce((a, b) => a + b, 0),
  })).sort((a, b) => b.episodes - a.episodes)[0];
}

/** 1067 minutos -> "17 horas"; 25620 -> "17 dias e 19 horas". */
export function longTime(minutes: number): string {
  const h = Math.round(minutes / 60);
  const days = Math.floor(h / 24);
  const rest = h % 24;
  const part = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (days === 0) return part(rest, 'hora', 'horas');
  return part(days, 'dia', 'dias') + (rest > 0 ? ` e ${part(rest, 'hora', 'horas')}` : '');
}
