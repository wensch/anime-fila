import { favoritePeriod, longTime, Recap } from './recap';
import { plural } from './text';

/** Tamanho das imagens: 9:16, o de Stories e Status. */
export const SLIDE_W = 1080;
export const SLIDE_H = 1920;

const INK = '#17161b';
const CREAM = '#f1eee6';
const RED = '#e5482d';
const YELLOW = '#ffd84d';
const DISPLAY = '"Recap Display", "Recap Text", sans-serif';
const TEXT = '"Recap Text", sans-serif';
const LEFT = 80;
const WIDTH = SLIDE_W - LEFT * 2;

type Ctx = CanvasRenderingContext2D;
/** Capa já carregada de uma série (null = não baixou: desenha o nome no lugar). */
export type CoverOf = (seriesId: string) => CanvasImageSource | null;

export interface Slide {
  id: string;
  /** O que a imagem diz, para leitores de tela. */
  text: string;
  /** `t`: segundos desde que a tela abriu; Infinity = pronta (é assim que ela é compartilhada). */
  draw(ctx: Ctx, t: number, cover: CoverOf): void;
}

const MONTHS = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];
const fmt = (n: number) => Math.round(n).toLocaleString('pt-BR');
const dayMonth = (at: number) => {
  const d = new Date(at);
  return `${d.getDate()} de ${MONTHS[d.getMonth()].toLowerCase()}`;
};

// ---- desenho ----

/** 0 -> 1 com freada, começando em `delay` e durando `dur` segundos. */
const ease = (t: number, delay = 0, dur = 0.45) => {
  const x = Math.max(0, Math.min(1, (t - delay) / dur));
  return 1 - Math.pow(1 - x, 4);
};

function fill(ctx: Ctx, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, SLIDE_W, SLIDE_H);
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const q = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + q, y);
  ctx.arcTo(x + w, y, x + w, y + h, q);
  ctx.arcTo(x + w, y + h, x, y + h, q);
  ctx.arcTo(x, y + h, x, y, q);
  ctx.arcTo(x, y, x + w, y, q);
  ctx.closePath();
}

/** Sobe e aparece. Tudo que `paint` desenhar entra junto. */
function rise(ctx: Ctx, k: number, paint: () => void, distance = 70): void {
  if (k <= 0) return;
  ctx.save();
  ctx.globalAlpha *= Math.min(1, k * 1.6);
  ctx.translate(0, (1 - k) * distance);
  paint();
  ctx.restore();
}

interface TextOpts {
  size: number;
  color: string;
  font?: string;
  weight?: number;
  max?: number;
  align?: CanvasTextAlign;
}

/** Uma linha; diminui a letra até caber em `max`. `y` é a linha de base. */
function line(ctx: Ctx, s: string, x: number, y: number, o: TextOpts): number {
  const font = o.font ?? DISPLAY;
  const weight = o.weight ?? (font === DISPLAY ? 400 : 700);
  let size = o.size;
  ctx.font = `${weight} ${size}px ${font}`;
  const w = ctx.measureText(s).width;
  const max = o.max ?? WIDTH;
  if (w > max) {
    size = Math.floor((size * max) / w);
    ctx.font = `${weight} ${size}px ${font}`;
  }
  ctx.fillStyle = o.color;
  ctx.textAlign = o.align ?? 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(s, x, y);
  return size;
}

/** Quebra em até `maxLines` linhas; o que não couber termina em reticências. */
function wrap(ctx: Ctx, s: string, max: number, maxLines: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of s.split(/\s+/)) {
    const next = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(next).width <= max || !cur) cur = next;
    else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur) lines.push(cur);
  const out = lines.slice(0, maxLines);
  const cut = (x: string) => {
    let c = x;
    while (c.length > 1 && ctx.measureText(`${c}…`).width > max) c = c.slice(0, -1);
    return `${c.trimEnd()}…`;
  };
  return out.map((l, i) =>
    (i === maxLines - 1 && lines.length > maxLines) || ctx.measureText(l).width > max ? cut(l) : l,
  );
}

/** Parágrafo; devolve a altura usada. `y` é o topo. */
function paragraph(
  ctx: Ctx,
  s: string,
  x: number,
  y: number,
  o: TextOpts & { lines?: number; lead?: number },
): number {
  const font = o.font ?? DISPLAY;
  ctx.font = `${o.weight ?? (font === DISPLAY ? 400 : 700)} ${o.size}px ${font}`;
  const lead = o.size * (o.lead ?? 1.2);
  const ls = wrap(ctx, s, o.max ?? WIDTH, o.lines ?? 3);
  ctx.fillStyle = o.color;
  ctx.textAlign = o.align ?? 'left';
  ctx.textBaseline = 'alphabetic';
  ls.forEach((l, i) => ctx.fillText(l, x, y + o.size * 0.86 + i * lead));
  return ls.length * lead;
}

/** Capa 16:9 recortada para preencher; sem a imagem, o nome do anime num fundo liso. */
function picture(
  ctx: Ctx,
  img: CanvasImageSource | null,
  title: string,
  x: number,
  y: number,
  w: number,
  h: number,
  r = 12,
): void {
  ctx.save();
  roundRect(ctx, x, y, w, h, r);
  ctx.clip();
  ctx.fillStyle = '#35333c';
  ctx.fillRect(x, y, w, h);
  if (img) {
    const iw = (img as HTMLImageElement).naturalWidth || Number((img as ImageBitmap).width);
    const ih = (img as HTMLImageElement).naturalHeight || Number((img as ImageBitmap).height);
    const s = Math.max(w / iw, h / ih);
    ctx.drawImage(img, x + (w - iw * s) / 2, y + (h - ih * s) / 2, iw * s, ih * s);
  } else {
    const size = Math.round(h * 0.15);
    paragraph(ctx, title, x + w * 0.08, y + h * 0.14, {
      size,
      color: CREAM,
      font: TEXT,
      weight: 900,
      max: w * 0.84,
      lines: 3,
    });
  }
  ctx.restore();
}

/** Mural de capas inclinado, deslizando devagar. */
function mural(ctx: Ctx, r: Recap, t: number, cover: CoverOf, height: number): void {
  const list = r.series.slice(0, MURAL_COVERS);
  const w = 400;
  const h = 225;
  const gap = 16;
  const drift = (Number.isFinite(t) ? Math.min(t, 6) : 1) * 22;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, SLIDE_W, height);
  ctx.clip();
  ctx.translate(SLIDE_W / 2, height / 2);
  ctx.rotate((-9 * Math.PI) / 180);
  const rows = Math.ceil((height + 400) / (h + gap));
  for (let c = 0; c < 4; c++) {
    for (let i = 0; i < rows; i++) {
      const s = list[(c * rows + i + c * 2) % list.length];
      const x = (c - 2) * (w + gap);
      const y = (i - rows / 2) * (h + gap) + (c % 2 ? drift : -drift) + (c % 2 ? -60 : 40);
      picture(ctx, cover(s.seriesId), s.title, x, y, w, h);
    }
  }
  ctx.restore();
}
/** Quantas capas o mural usa (e, portanto, quantas precisam ser baixadas). */
export const MURAL_COVERS = 36;
/** Com menos episódios que isso, "meu mês" e "meu horário" seriam puro acaso. */
const MIN_FOR_HABITS = 10;

// ---- espera ----

/** Os algarismos da capa: a tela de espera usa os mesmos, no mesmo lugar, e vira a capa no fim. */
function bigYear(ctx: Ctx, year: number, color: string, shift = 0): void {
  const o = { size: 650, color, max: 980, align: 'center' as const };
  line(ctx, String(year).slice(0, 2), SLIDE_W / 2 - shift, 790, o);
  line(ctx, String(year).slice(2), SLIDE_W / 2 + shift, 1370, o);
}
const YEAR_TOP = 300;
const YEAR_BOTTOM = 1390;
/** Segundos da entrada da capa que já aconteceram quando ela vem da tela de espera. */
export const COVER_FROM_LOADING_S = 0.6;

export interface LoadingFrame {
  year: number;
  /** 0..1 */
  progress: number;
  /** O que está acontecendo agora, e o número que cresce (episódios lidos, capas). */
  stage: string;
  count: string;
  covers: CanvasImageSource[];
}

/** A espera do recap: o ano se enche de baixo para cima enquanto as capas da pessoa passam. */
export function drawLoading(ctx: Ctx, t: number, f: LoadingFrame): void {
  fill(ctx, RED);
  bigYear(ctx, f.year, '#b7341d');
  const level = YEAR_BOTTOM - (YEAR_BOTTOM - YEAR_TOP) * f.progress;
  ctx.save();
  ctx.beginPath();
  // Superfície ondulada, que assenta quando enche.
  const wave = 14 * Math.min(1, (1 - f.progress) * 6);
  ctx.moveTo(0, SLIDE_H);
  for (let x = 0; x <= SLIDE_W; x += 30)
    ctx.lineTo(
      x,
      level + Math.sin(x / 110 + t * 3.2) * wave + Math.sin(x / 47 - t * 2.1) * wave * 0.4,
    );
  ctx.lineTo(SLIDE_W, SLIDE_H);
  ctx.closePath();
  ctx.clip();
  bigYear(ctx, f.year, CREAM);
  ctx.restore();

  line(ctx, f.stage, SLIDE_W / 2, 1530, {
    size: 50,
    color: INK,
    font: TEXT,
    weight: 900,
    align: 'center',
  });
  if (f.count) line(ctx, f.count, SLIDE_W / 2, 1615, { size: 62, color: CREAM, align: 'center' });

  const w = 288;
  const step = w + 18;
  const n = f.covers.length;
  if (n === 0) return;
  // Repete a fila o bastante para nunca aparecer um buraco.
  const loop = n * step;
  const offset = (t * 130) % loop;
  for (let x = -offset, i = 0; x < SLIDE_W; x += step, i++)
    if (x > -w) picture(ctx, f.covers[i % n], '', x, 1700, w, 162);
}

// ---- telas ----

/** As telas do recap, na ordem. Tela sem dado para mostrar não entra; sem nada no ano, lista vazia. */
export function recapSlides(r: Recap): Slide[] {
  if (r.series.length === 0) return [];
  const slides: Slide[] = [];
  const animes = plural(r.series.length, 'anime', 'animes');
  const top = r.series[0];

  // Capa
  const since = r.partialFrom !== null ? `Conta a partir de ${dayMonth(r.partialFrom)}` : null;
  const until = r.ongoing ? 'Até agora' : null;
  const note = since ?? until;
  slides.push({
    id: 'capa',
    text: `Meu ano em anime, ${r.year}. ${note ?? ''}`.trim(),
    draw(ctx, t) {
      fill(ctx, RED);
      bigYear(ctx, r.year, CREAM, (1 - ease(t, 0, COVER_FROM_LOADING_S)) * 1000);
      rise(ctx, ease(t, COVER_FROM_LOADING_S), () =>
        line(ctx, 'Meu ano em anime', SLIDE_W / 2, 1560, {
          size: 92,
          color: INK,
          align: 'center',
        }),
      );
      if (note)
        rise(ctx, ease(t, COVER_FROM_LOADING_S + 0.15), () =>
          line(ctx, note, SLIDE_W / 2, 1650, {
            size: 44,
            color: INK,
            font: TEXT,
            weight: 900,
            align: 'center',
          }),
        );
    },
  });

  // Quantos animes
  slides.push({
    id: 'animes',
    text: `Assisti a ${animes}.`,
    draw(ctx, t, cover) {
      fill(ctx, INK);
      mural(ctx, r, t, cover, 1060);
      ctx.fillStyle = INK;
      ctx.fillRect(0, 1060, SLIDE_W, SLIDE_H - 1060);
      rise(ctx, ease(t, 0.1), () => {
        const n = fmt(r.series.length * ease(t, 0.1, 1.2));
        line(ctx, n, LEFT - 12, 1520, { size: 480, color: CREAM });
      });
      rise(ctx, ease(t, 0.4), () =>
        line(ctx, r.series.length === 1 ? 'anime no ano' : 'animes no ano', LEFT, 1680, {
          size: 100,
          color: YELLOW,
        }),
      );
    },
  });

  // Episódios e horas
  const minutes = r.minutes ?? 0;
  const hours = Math.round(minutes / 60);
  const nonstop = minutes >= 24 * 60 ? `O mesmo que ${longTime(minutes)} sem parar` : null;
  slides.push({
    id: 'tempo',
    text:
      `${plural(r.episodes, 'episódio', 'episódios')}` +
      (hours > 0 ? ` e ${plural(hours, 'hora', 'horas')}. ${nonstop ?? ''}` : '.').trimEnd(),
    draw(ctx, t) {
      fill(ctx, CREAM);
      const two = hours > 0;
      const y = two ? 560 : 900;
      rise(ctx, ease(t), () =>
        line(ctx, fmt(r.episodes * ease(t, 0, 1.2)), LEFT - 8, y, { size: 330, color: RED }),
      );
      rise(ctx, ease(t, 0.1), () =>
        line(ctx, r.episodes === 1 ? 'episódio' : 'episódios', LEFT, y + 120, {
          size: 88,
          color: INK,
        }),
      );
      if (!two) return;
      rise(ctx, ease(t, 0.55), () =>
        line(ctx, fmt(hours * ease(t, 0.55, 1.1)), LEFT - 8, 1120, { size: 330, color: INK }),
      );
      rise(ctx, ease(t, 0.65), () =>
        line(ctx, hours === 1 ? 'hora' : 'horas', LEFT, 1240, { size: 88, color: INK }),
      );
      if (nonstop)
        rise(ctx, ease(t, 1.1), () => {
          ctx.fillStyle = INK;
          ctx.fillRect(LEFT, 1390, WIDTH, 6);
          paragraph(ctx, nonstop, LEFT, 1440, { size: 64, color: INK, lines: 3, lead: 1.25 });
        });
    },
  });

  // O que mais vi
  const next = r.series.slice(1, 5);
  slides.push({
    id: 'mais-visto',
    text:
      `O anime que eu mais vi: ${top.title}, ${plural(top.episodes, 'episódio', 'episódios')}.` +
      (next.length > 0
        ? ` Depois: ${next.map((s) => `${s.title}, ${s.episodes}`).join('; ')}.`
        : ''),
    draw(ctx, t, cover) {
      fill(ctx, YELLOW);
      rise(ctx, ease(t), () => line(ctx, 'O que eu mais vi', LEFT, 250, { size: 92, color: INK }));
      const k = ease(t, 0.15, 0.5);
      ctx.save();
      ctx.translate(SLIDE_W / 2, 590);
      ctx.rotate((((1 - k) * 12 - 2) * Math.PI) / 180);
      ctx.globalAlpha = Math.min(1, k * 2);
      picture(ctx, cover(top.seriesId), top.title, -WIDTH / 2, -259, WIDTH, 518, 18);
      ctx.restore();
      rise(ctx, ease(t, 0.4), () => {
        const h = paragraph(ctx, top.title, LEFT, 905, {
          size: 68,
          color: INK,
          lines: 2,
          lead: 1.15,
        });
        line(ctx, plural(top.episodes, 'episódio', 'episódios'), LEFT, 905 + h + 56, {
          size: 52,
          color: '#a8260f',
          font: TEXT,
          weight: 900,
        });
      });
      next.forEach((s, i) => {
        const y = 1215 + i * 150;
        rise(ctx, ease(t, 0.6 + i * 0.1), () => {
          picture(ctx, cover(s.seriesId), s.title, LEFT, y, 214, 120, 10);
          ctx.font = `900 42px ${TEXT}`;
          const ls = wrap(ctx, s.title, 540, 2);
          ls.forEach((l, j) =>
            line(ctx, l, 324, y + (ls.length === 1 ? 75 : 50 + j * 50), {
              size: 42,
              color: INK,
              font: TEXT,
              weight: 900,
              max: 560,
            }),
          );
          line(ctx, String(s.episodes), SLIDE_W - LEFT, y + 84, {
            size: 68,
            color: INK,
            align: 'right',
            max: 130,
          });
        });
      });
    },
  });

  // Gêneros
  const genres = r.genres.slice(0, 7);
  if (genres.length >= 3 && genres[0].animes > 1) {
    const headline = `${genres[0].name} foi o que mais apareceu`;
    slides.push({
      id: 'generos',
      text: `${headline}. ${genres.map((g) => `${g.name}: ${plural(g.animes, 'anime', 'animes')}`).join('; ')}.`,
      draw(ctx, t) {
        fill(ctx, INK);
        rise(ctx, ease(t), () =>
          paragraph(ctx, headline, LEFT, 180, { size: 84, color: YELLOW, lines: 3, lead: 1.16 }),
        );
        const step = 1180 / genres.length;
        genres.forEach((g, i) => {
          const y = 530 + i * step;
          const k = ease(t, 0.25 + i * 0.08, 0.6);
          rise(
            ctx,
            k,
            () => {
              const o = { size: 50, color: CREAM, font: TEXT, weight: 900 };
              line(ctx, g.name, LEFT, y + 46, { ...o, max: 700 });
              line(ctx, String(g.animes), SLIDE_W - LEFT, y + 46, { ...o, align: 'right' });
            },
            30,
          );
          ctx.fillStyle = i === 0 ? YELLOW : RED;
          const w = ((WIDTH * g.animes) / genres[0].animes) * k;
          if (w > 1) {
            roundRect(ctx, LEFT, y + 68, w, 44, 8);
            ctx.fill();
          }
        });
        rise(ctx, ease(t, 1), () =>
          line(ctx, 'Um anime conta em mais de um gênero', LEFT, 1790, {
            size: 38,
            color: '#b5b1bd',
            font: TEXT,
          }),
        );
      },
    });
  }

  // Meses
  const best = Math.max(...r.byMonth);
  const bestMonth = r.byMonth.indexOf(best);
  const monthsNote =
    'Episódios vistos em cada mês' +
    (r.partialFrom !== null ? `, desde ${dayMonth(r.partialFrom)}` : '');
  if (r.episodes >= MIN_FOR_HABITS)
    slides.push({
      id: 'meses',
      text: `${MONTHS[bestMonth]} foi o meu mês, com ${plural(best, 'episódio', 'episódios')}. ${monthsNote}. ${r.byMonth
        .map((v, i) => `${MONTHS[i]}: ${v}`)
        .join('; ')}.`,
      draw(ctx, t) {
        fill(ctx, RED);
        rise(ctx, ease(t), () =>
          paragraph(ctx, `${MONTHS[bestMonth]} foi o meu mês`, LEFT, 180, {
            size: 96,
            color: CREAM,
            lines: 2,
            lead: 1.16,
          }),
        );
        const w = 62;
        const step = (WIDTH - w) / 11;
        const base = 1560;
        const tall = 980;
        r.byMonth.forEach((v, i) => {
          const x = LEFT + i * step;
          const k = ease(t, 0.25 + i * 0.05, 0.6);
          const h = Math.max(v > 0 ? 10 : 4, (tall * v) / best) * k;
          ctx.fillStyle = i === bestMonth ? YELLOW : CREAM;
          roundRect(ctx, x, base - h, w, h, 8);
          ctx.fill();
          if (v > 0)
            rise(
              ctx,
              k,
              () =>
                line(ctx, String(v), x + w / 2, base - h - 18, {
                  size: 36,
                  color: i === bestMonth ? YELLOW : CREAM,
                  font: TEXT,
                  weight: 900,
                  align: 'center',
                  max: step,
                }),
              0,
            );
          line(ctx, MONTHS[i].charAt(0), x + w / 2, base + 58, {
            size: 42,
            color: i === bestMonth ? YELLOW : CREAM,
            font: TEXT,
            weight: 900,
            align: 'center',
          });
        });
        rise(ctx, ease(t, 1), () =>
          line(ctx, monthsNote, LEFT, 1750, {
            size: 44,
            color: CREAM,
            font: TEXT,
            weight: 900,
          }),
        );
      },
    });

  // Horário
  const fav = favoritePeriod(r.byHour);
  const share = Math.round((fav.episodes / r.episodes) * 100);
  const when = fav.name === 'noite' ? 'à noite' : `de ${fav.name}`;
  const range = `entre ${fav.from}h e ${fav.to === 24 ? 'meia-noite' : `${fav.to}h`}`;
  const shareText = `${share}% dos episódios terminaram ${range}`;
  if (r.episodes >= MIN_FOR_HABITS)
    slides.push({
      id: 'horario',
      text: `Meu horário é ${when}. ${shareText}.`,
      draw(ctx, t) {
        fill(ctx, INK);
        rise(ctx, ease(t), () => {
          line(ctx, 'Meu horário é', LEFT, 260, { size: 92, color: CREAM });
          line(ctx, when, LEFT, 385, { size: 120, color: YELLOW });
        });
        const cx = SLIDE_W / 2;
        const cy = 1000;
        const r0 = 190;
        const peak = Math.max(...r.byHour);
        r.byHour.forEach((v, h) => {
          const a = ((h + 0.5) / 24) * Math.PI * 2 - Math.PI / 2;
          const on = h >= fav.from && h < fav.to;
          const len = (v > 0 ? 16 + (235 * v) / peak : 5) * ease(t, 0.25 + h * 0.025, 0.5);
          ctx.strokeStyle = on ? YELLOW : v > 0 ? CREAM : '#55525e';
          ctx.lineWidth = 36;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
          ctx.lineTo(cx + Math.cos(a) * (r0 + len), cy + Math.sin(a) * (r0 + len));
          ctx.stroke();
        });
        const label = { size: 40, color: '#b5b1bd', font: TEXT, weight: 900, max: 120 };
        const c = { ...label, align: 'center' as const };
        line(ctx, '0h', cx, cy - 118, c);
        line(ctx, '12h', cx, cy + 146, c);
        line(ctx, '6h', cx + 128, cy + 14, c);
        line(ctx, '18h', cx - 122, cy + 14, c);
        rise(ctx, ease(t, 1), () =>
          paragraph(ctx, shareText, LEFT, 1580, {
            size: 54,
            color: CREAM,
            font: TEXT,
            weight: 900,
            lines: 3,
            lead: 1.3,
          }),
        );
      },
    });

  // Maratona
  const day = r.bestDay;
  if (day && day.episodes >= 3) {
    const [first, ...others] = day.titles;
    const what =
      others.length === 0
        ? `Só de ${first}`
        : `${first} e mais ${plural(others.length, 'anime', 'animes')}`;
    const streak = r.streak >= 3 ? r.streak : 0;
    slides.push({
      id: 'maratona',
      text:
        `Minha maior maratona: ${day.episodes} episódios num dia só, ${dayMonth(day.at)}. ${what}.` +
        (streak ? ` Maior sequência: ${streak} dias seguidos.` : ''),
      draw(ctx, t) {
        fill(ctx, CREAM);
        rise(ctx, ease(t), () =>
          line(ctx, 'Minha maior maratona', LEFT, 260, { size: 92, color: INK }),
        );
        rise(ctx, ease(t, 0.15), () =>
          line(ctx, fmt(day.episodes * ease(t, 0.15, 0.9)), LEFT - 12, 790, {
            size: 520,
            color: RED,
          }),
        );
        rise(ctx, ease(t, 0.35), () => {
          line(ctx, 'episódios num dia só', LEFT, 920, { size: 80, color: INK });
          paragraph(ctx, `${dayMonth(day.at)}. ${what}`, LEFT, 970, {
            size: 46,
            color: INK,
            font: TEXT,
            weight: 900,
            lines: 3,
            lead: 1.3,
          });
        });
        if (!streak) return;
        rise(ctx, ease(t, 0.8), () => {
          ctx.fillStyle = INK;
          ctx.fillRect(0, 1260, SLIDE_W, SLIDE_H - 1260);
          line(ctx, String(streak), LEFT - 6, 1560, { size: 260, color: YELLOW });
          line(ctx, 'dias seguidos vendo anime', LEFT, 1690, { size: 72, color: CREAM });
        });
      },
    });
  }

  // Resumo
  const rows = [
    animes,
    plural(r.episodes, 'episódio', 'episódios').replace(String(r.episodes), fmt(r.episodes)),
    ...(hours > 0 ? [plural(hours, 'hora', 'horas').replace(String(hours), fmt(hours))] : []),
  ];
  slides.push({
    id: 'resumo',
    text: `Meu ${r.year} em anime: ${rows.join(', ')}. Mais visto: ${top.title}. ${note ?? ''}`.trim(),
    draw(ctx, t, cover) {
      fill(ctx, INK);
      mural(ctx, r, t, cover, SLIDE_H);
      const k = ease(t, 0.1, 0.55);
      ctx.save();
      ctx.translate(0, (1 - k) * 1200);
      const h = 560 + rows.length * 112;
      const y = (SLIDE_H - h) / 2;
      ctx.fillStyle = RED;
      roundRect(ctx, 70, y, 940, h, 28);
      ctx.fill();
      const x = 130;
      const max = 820;
      line(ctx, `Meu ${r.year} em anime`, x, y + 130, { size: 62, color: INK, max });
      rows.forEach((s, i) => line(ctx, s, x, y + 260 + i * 112, { size: 88, color: CREAM, max }));
      const below = y + 260 + rows.length * 112;
      line(ctx, 'Mais visto', x, below - 20, {
        size: 40,
        color: INK,
        font: TEXT,
        weight: 900,
        max,
      });
      paragraph(ctx, top.title, x, below, { size: 54, color: YELLOW, max, lines: 2, lead: 1.2 });
      line(
        ctx,
        note ? `${note}. Feito com o CrunchySync` : 'Feito com o CrunchySync',
        x,
        y + h - 50,
        {
          size: 38,
          color: INK,
          font: TEXT,
          weight: 900,
          max,
        },
      );
      ctx.restore();
    },
  });
  return slides;
}

/** Crédito da trilha, exigido pela licença dela; só aparece no vídeo. */
export function drawMusicCredit(ctx: CanvasRenderingContext2D, t: number): void {
  const text = 'Música: Eleven Music';
  const style = { size: 32, color: CREAM, font: TEXT, weight: 700, max: 600 };
  ctx.save();
  ctx.globalAlpha = ease(t, 0.5, 0.4);
  ctx.font = `700 32px ${TEXT}`;
  const w = ctx.measureText(text).width + 56;
  ctx.fillStyle = INK;
  roundRect(ctx, (SLIDE_W - w) / 2, SLIDE_H - 330, w, 64, 14);
  ctx.fill();
  line(ctx, text, (SLIDE_W - w) / 2 + 28, SLIDE_H - 287, style);
  ctx.restore();
}
