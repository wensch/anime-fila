import { Injectable, computed, inject, signal } from '@angular/core';
import {
  ALL_MONTHS,
  MonthSeries,
  monthLabel,
  monthStart,
  monthsOf,
  seasonLabel,
  seasonOptions,
  seasonStart,
  seasonsBySeries,
  seriesWatchedIn,
} from '../months';
import { buildAnimeListHtml, pdfFileName } from '../pdf';
import { buildAnimeListText } from '../list-text';
import { plural } from '../text';
import { buildYearText, recapYear } from '../year-text';
import { DataStore } from './data.store';
import { copyText } from './copy-text';
import { NoticeService } from './notice.service';
import { printPdf } from './print-pdf';

export type AnimeShown = MonthSeries & { seasons: ReadonlySet<string> };

/** A tela Temporada: os animes que você acompanha por temporada ou por mês (um dos dois). */
@Injectable({ providedIn: 'root' })
export class AnimesState {
  private readonly data = inject(DataStore);
  private readonly notice = inject(NoticeService);

  /** Como agrupar: pela temporada de anime (padrão) ou pelo mês em que você assistiu. */
  readonly mode = signal<'season' | 'month'>('season');
  /** Mês escolhido ("2026-11" ou "all"); null = o mais recente com algo assistido. */
  private readonly monthSel = signal<string | null>(null);
  /** Temporada escolhida ("fall-2026" ou "?" = sem temporada); null = a mais recente. */
  private readonly seasonSel = signal<string | null>(null);
  readonly exportingPdf = signal(false);

  readonly months = computed(() => monthsOf(this.data.episodes()));
  readonly activeMonth = computed<string | null>(() => {
    const sel = this.monthSel();
    const list = this.months();
    if (sel === ALL_MONTHS) return ALL_MONTHS;
    return sel && list.some((m) => m.key === sel) ? sel : (list[0]?.key ?? null);
  });
  /** Todas as séries do histórico, com as temporadas de cada uma. */
  private readonly allAnimes = computed<AnimeShown[]>(() => {
    const covers = this.data.covers();
    const seasons = seasonsBySeries(this.data.episodes(), this.data.seriesMeta());
    return seriesWatchedIn(this.data.episodes(), ALL_MONTHS).map((s) => ({
      ...s,
      coverUrl: covers[s.seriesId] ?? s.coverUrl,
      seasons: seasons.get(s.seriesId) ?? new Set<string>(),
    }));
  });
  readonly seasonOpts = computed(() => seasonOptions(this.allAnimes()));
  readonly activeSeason = computed<string | null>(() => {
    const sel = this.seasonSel();
    const list = this.seasonOpts();
    return sel && list.some((o) => o.key === sel) ? sel : (list[0]?.key ?? null);
  });
  /** A lista na tela: os animes da temporada escolhida ou os vistos no mês escolhido. */
  readonly shown = computed<AnimeShown[]>(() => {
    if (this.mode() === 'season') {
      const sel = this.activeSeason();
      if (sel === null) return [];
      return this.allAnimes().filter((i) =>
        sel === '?' ? i.seasons.size === 0 : i.seasons.has(sel),
      );
    }
    const month = this.activeMonth();
    if (!month) return [];
    const covers = this.data.covers();
    const seasons = seasonsBySeries(this.data.episodes(), this.data.seriesMeta());
    return seriesWatchedIn(this.data.episodes(), month).map((s) => ({
      ...s,
      coverUrl: covers[s.seriesId] ?? s.coverUrl,
      seasons: seasons.get(s.seriesId) ?? new Set<string>(),
    }));
  });
  /** Nome do que está sendo mostrado: "Outono 2026" ou "novembro de 2026". */
  private readonly scope = computed(() => {
    if (this.mode() === 'season') {
      const key = this.activeSeason();
      return key ? seasonLabel(key) : '';
    }
    const month = this.activeMonth();
    return month === ALL_MONTHS ? 'todo o histórico' : monthLabel(month ?? '', true);
  });
  readonly summary = computed(() => {
    const n = plural(this.shown().length, 'anime', 'animes');
    return this.mode() === 'season'
      ? `${n} que você acompanha em ${this.scope()}`
      : `${n} em ${this.scope()}`;
  });
  /** O período escolhido começa antes do que o app enxerga do histórico: pode estar incompleto. */
  readonly gap = computed(() => {
    const from = this.data.coverageFrom();
    if (from === null || !this.data.mayHaveMore()) return null;
    let start = 0;
    if (this.mode() === 'season') {
      const key = this.activeSeason();
      start = key && key !== '?' ? seasonStart(key) : 0;
    } else {
      const month = this.activeMonth();
      start = month && month !== ALL_MONTHS ? monthStart(month) : 0;
    }
    return start !== 0 && start < from ? from : null;
  });

  setMode(mode: 'season' | 'month'): void {
    this.mode.set(mode);
  }
  selectMonth(key: string): void {
    this.monthSel.set(key);
  }
  selectSeason(key: string): void {
    this.seasonSel.set(key);
  }

  /** Copia a lista que está na tela em Markdown (só os nomes). */
  async copyList(): Promise<void> {
    const items = this.shown();
    if (items.length === 0) return;
    const scope = this.scope();
    const text = buildAnimeListText({
      title:
        this.mode() === 'season' ? `Animes da temporada ${scope}` : `Animes assistidos em ${scope}`,
      subtitle: this.summary(),
      items: items.map((i) => ({ title: i.title })),
      generatedAt: new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }),
    });
    await copyText(this.notice, text);
  }

  /** Os anos que os botões "Copiar o ano" levam: o da retrospectiva e o anterior, para comparar. */
  readonly years = [recapYear(), recapYear() - 1];

  /** Copia o ano inteiro: cada episódio visto, com dia, hora e o que ficou pela metade. */
  async copyYear(year: number): Promise<void> {
    const out = buildYearText(this.data.episodes(), year, this.data.coverageFrom());
    if (out.episodes === 0) {
      this.notice.show(`Nada assistido em ${year} no histórico que o app conhece.`);
      return;
    }
    await copyText(this.notice, out.text);
  }

  /**
   * Exporta em PDF a lista que está na tela (temporada ou mês escolhido): no celular abre a impressão
   * do Android ("Salvar como PDF"); no navegador abre uma janela e chama o diálogo de impressão.
   */
  async exportPdf(): Promise<void> {
    const items = this.shown();
    if (items.length === 0 || this.exportingPdf()) return;
    const scope = this.scope();
    const title =
      this.mode() === 'season' ? `Animes da temporada ${scope}` : `Animes assistidos em ${scope}`;
    const html = buildAnimeListHtml({
      title,
      subtitle: this.summary(),
      items: items.map((i) => ({ title: i.title, coverUrl: i.coverUrl })),
      generatedAt: new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }),
    });
    const name = pdfFileName(title);
    this.exportingPdf.set(true);
    try {
      await printPdf(this.notice, html, name);
    } finally {
      this.exportingPdf.set(false);
    }
  }
}
