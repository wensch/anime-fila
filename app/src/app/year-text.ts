import { Episode } from './models';

/** O ano da retrospectiva: em janeiro ainda é o que acabou de terminar. */
export function recapYear(now = new Date()): number {
  return now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
}

export interface YearText {
  text: string;
  animes: number;
  episodes: number;
}

const two = (n: number) => String(n).padStart(2, '0');
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * Tudo que foi visto no ano, em texto: uma linha por temporada de cada série, com cada episódio no
 * formato `número@MMDD-HHMM` (hora do celular) e a porcentagem quando ele não foi terminado. Conta
 * também o que só foi começado, que não vai para o Isekanto. Nada da conta entra aqui.
 */
export function buildYearText(
  episodes: Episode[],
  year: number,
  coverageFrom: number | null,
): YearText {
  const lines = new Map<
    string,
    { title: string; season: number; eps: { at: number; s: string }[] }
  >();
  const animes = new Set<string>();
  let total = 0;
  for (const e of episodes) {
    const at = Date.parse(e.watchedAt ?? '');
    const d = new Date(at);
    if (Number.isNaN(at) || d.getFullYear() !== year) continue;
    const season = e.seasonNumber ?? 1;
    const key = `${e.seriesId}/${season}`;
    let line = lines.get(key);
    if (!line) lines.set(key, (line = { title: oneLine(e.seriesTitle), season, eps: [] }));
    const when = `${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`;
    const p = e.progress ?? 1;
    const part = p < 0.9 ? `(${Math.round(p * 100)}%)` : '';
    line.eps.push({ at, s: `${e.episodeNumber ?? '?'}@${when}${part}` });
    animes.add(e.seriesId);
    total++;
  }
  const from = coverageFrom === null ? '?' : new Date(coverageFrom).toISOString().slice(0, 10);
  const body = [...lines.values()]
    .map((l) => ({ ...l, eps: l.eps.sort((a, b) => a.at - b.at) }))
    .sort((a, b) => a.eps[0].at - b.eps[0].at)
    .map((l) => `${l.title} | T${l.season} | ${l.eps.map((e) => e.s).join(' ')}`);
  return {
    text: `# CrunchySync ${year}\nhistórico desde ${from} · ${animes.size} animes · ${total} episódios\n\n${body.join('\n')}\n`,
    animes: animes.size,
    episodes: total,
  };
}
