import { Injectable, computed, inject, signal } from '@angular/core';
import { EPISODE_LIMITS } from '../endpoints';
import {
  EMPTY_FILTERS,
  Filters,
  SeriesSort,
  coverageGap,
  filterEpisodes,
  filterSeries,
} from '../history';
import { DataStore } from './data.store';
import { HistoryMode, Tab } from './tabs';

export const PAGE = 100;

/**
 * A tela Histórico: lista de séries e de episódios, com busca, filtros, seleção e a abertura dos
 * episódios de uma série. Séries e Episódios guardam filtros separados.
 */
@Injectable({ providedIn: 'root' })
export class HistoryState {
  private readonly data = inject(DataStore);

  readonly mode = signal<HistoryMode>('series');
  readonly seriesFilters = signal<Filters>({ ...EMPTY_FILTERS });
  readonly episodeFilters = signal<Filters>({ ...EMPTY_FILTERS });
  readonly sort = signal<SeriesSort>('recent');
  readonly limit = signal(PAGE);
  readonly filtersOpen = signal(false);
  /** Título da série aberta pelo card (mostra a faixa "← Voltar"); null = lista normal. */
  readonly drillTitle = signal<string | null>(null);
  /** De onde veio a série aberta: é para onde o Voltar leva. */
  readonly drillOrigin = signal<Tab>('history');

  readonly selected = signal<ReadonlySet<string>>(new Set());
  readonly selectedSeries = signal<ReadonlySet<string>>(new Set());
  /** Modo "Selecionar várias" da lista de séries: só então as caixinhas aparecem. */
  readonly selectMode = signal(false);

  /** Filtros da lista que está na tela (o que a interface mostra e edita). */
  readonly filters = computed(() =>
    this.mode() === 'series' ? this.seriesFilters() : this.episodeFilters(),
  );
  /** Datas ao contrário (de depois de até): explica por que a lista fica vazia. */
  readonly dateRangeInverted = computed(() => {
    const f = this.filters();
    return !!f.from && !!f.to && f.from > f.to;
  });
  readonly visibleSeries = computed(() =>
    filterSeries(this.data.allSeries(), this.seriesFilters(), this.sort()),
  );
  readonly visibleEpisodes = computed(() =>
    filterEpisodes(this.data.episodes(), this.episodeFilters()),
  );
  readonly shownEpisodes = computed(() => this.visibleEpisodes().slice(0, this.limit()));
  /** Filtros ativos além da busca por texto (vira o número no botão "Filtros"). */
  readonly activeFilterCount = computed(() => {
    const f = this.filters();
    return [f.from, f.to, f.epMin, f.epMax, f.olderThanMonths].filter((v) => v !== '' && v !== null)
      .length;
  });
  readonly hasFilters = computed(() => {
    const f = this.filters();
    return !!(
      f.seriesId ||
      f.query ||
      f.from ||
      f.to ||
      f.epMin !== null ||
      f.epMax !== null ||
      f.olderThanMonths !== null
    );
  });
  /** Filtro pede algo mais antigo do que o app enxerga: série antiga não apareceria. */
  readonly coverageGapAt = computed(() =>
    coverageGap(this.data.episodes(), this.data.mayHaveMore(), this.filters()),
  );
  /** Há uma barra de remoção fixa embaixo (seleção). */
  readonly actionBarVisible = computed(
    () =>
      (this.mode() === 'episodes' && this.selected().size > 0) ||
      (this.mode() === 'series' && this.selectedSeries().size > 0),
  );

  constructor() {
    // Recarregar a lista desmarca tudo; sair da conta zera filtros, seleção e série aberta.
    this.data.on('refreshed', () => {
      this.selected.set(new Set());
      this.selectedSeries.set(new Set());
    });
    this.data.on('logout', () => {
      this.selected.set(new Set());
      this.selectedSeries.set(new Set());
      this.selectMode.set(false);
      this.drillTitle.set(null);
      this.mode.set('series');
      this.seriesFilters.set({ ...EMPTY_FILTERS });
      this.episodeFilters.set({ ...EMPTY_FILTERS });
    });
  }

  // ---- filtros ----

  setFilter(patch: Partial<Filters>): void {
    const target = this.mode() === 'series' ? this.seriesFilters : this.episodeFilters;
    target.update((f) => ({ ...f, ...patch }));
    this.limit.set(PAGE);
    if (this.mode() === 'episodes') this.pruneSelection();
  }

  setNumber(key: 'epMin' | 'epMax', raw: string): void {
    const n = raw.trim() === '' ? null : Number(raw);
    this.setFilter({ [key]: n !== null && Number.isFinite(n) ? n : null });
  }

  setStale(raw: string): void {
    const n = Number(raw);
    this.setFilter({ olderThanMonths: raw === '' || !Number.isFinite(n) ? null : n });
  }

  setMaxEpisodes(raw: string): void {
    const n = Number(raw);
    if (!EPISODE_LIMITS.includes(n) || n === this.data.settings.maxEpisodes()) return;
    this.data.settings.setMaxEpisodes(n);
    void this.data.refresh();
  }

  clearFilters(): void {
    if (this.mode() === 'series') {
      this.seriesFilters.set({ ...EMPTY_FILTERS });
    } else {
      this.episodeFilters.set({ ...EMPTY_FILTERS });
      this.drillTitle.set(null);
      this.pruneSelection();
    }
    this.limit.set(PAGE);
  }

  /** Tira da seleção o que o filtro atual esconde: a barra só remove o que a tela mostra. */
  private pruneSelection(): void {
    const visible = new Set(this.visibleEpisodes().map((e) => e.episodeId));
    this.selected.update((s) => new Set([...s].filter((id) => visible.has(id))));
  }

  // ---- seleção ----

  toggle(id: string): void {
    this.selected.update((s) => toggled(s, id));
  }

  toggleSeries(id: string): void {
    this.selectedSeries.update((s) => toggled(s, id));
  }

  toggleSelectMode(): void {
    this.selectMode.update((v) => !v);
    this.selectedSeries.set(new Set());
  }

  selectAllVisible(): void {
    this.selected.set(new Set(this.visibleEpisodes().map((e) => e.episodeId)));
  }

  clearSelection(): void {
    this.selected.set(new Set());
  }

  // ---- série aberta pelo card ----

  /** Mostra só os episódios de uma série. `origin` é a tela de onde a pessoa veio. */
  openDrill(seriesId: string, title: string, origin: Tab): void {
    this.drillOrigin.set(origin);
    this.episodeFilters.set({ ...EMPTY_FILTERS, seriesId });
    this.drillTitle.set(title);
    this.selected.set(new Set());
    this.filtersOpen.set(false);
    this.limit.set(PAGE);
    this.mode.set('episodes');
  }

  /** Desfaz a série aberta e volta à lista de séries. */
  closeDrill(): void {
    this.episodeFilters.set({ ...EMPTY_FILTERS });
    this.drillTitle.set(null);
    this.filtersOpen.set(false);
    this.mode.set('series');
  }

  /** Troca entre a lista de séries e a de episódios (sem série aberta). */
  switchMode(mode: HistoryMode): void {
    if (mode === this.mode()) return;
    this.mode.set(mode);
    this.selectMode.set(false);
    this.selectedSeries.set(new Set());
    this.selected.set(new Set());
    this.filtersOpen.set(false);
    this.limit.set(PAGE);
  }
}

function toggled(set: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
}
