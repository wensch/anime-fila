import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { CoverCacheService } from './cover-cache.service';
import { keyOf } from './cover-cache';
import { DialogFocus } from './dialog-focus';
import { ExternalLink, episodeUrl } from './external-link';
import { HomeWidget } from './home-widget';
import { PdfPrint, buildAnimeListHtml, pdfFileName } from './pdf';
import { plural, relativeTime } from './text';
import { ApiError, CrunchyrollService, SessionExpiredError } from './crunchyroll.service';
import { DiagnosticsService } from './diagnostics.service';
import {
  ARCHIVE_MAX,
  ApiConfig,
  EPISODE_LIMITS,
  isCrunchyrollUrl,
  FULL_SCAN_LIMIT,
  MAX_REMOVE_ROUNDS,
  NEXT_RETRY_MS,
  NEXT_TTL_EMPTY_MS,
  NEXT_TTL_MS,
  QUEUE_CANDIDATES,
  QUEUE_CONCURRENCY,
  limitLabel,
} from './endpoints';
import {
  ContinueItem,
  EMPTY_FILTERS,
  Filters,
  SeriesSort,
  coverageGap,
  continueWatching,
  coverageStart,
  episodesOfSeries,
  filterEpisodes,
  filterSeries,
  groupBySeries,
  isWatched,
  latestPerSeries,
  mergeArchive,
} from './history';
import { NextState, needsResolve } from './queue';
import { Episode, SeriesMeta } from './models';
import {
  ALL_MONTHS,
  MonthSeries,
  monthLabel,
  monthStart,
  monthsOf,
  seasonLabel,
  seasonsBySeries,
  seasonOptions,
  seasonStart,
  seriesWatchedIn,
} from './months';
import { BackState, backAction } from './navigation';
import { SettingsService } from './settings.service';
import { UpdateService } from './update.service';
import {
  CAROUSEL_CARD,
  HERO_RAIL_CARD,
  HERO_SHAPE,
  LIST_THUMB,
  WIDGET_SIZES,
  WIDGET_SIZE_LABEL,
  WIDGET_STYLES,
  WIDGET_STYLE_LABEL,
  WidgetSize,
  WidgetStyle,
  WidgetSyncConfig,
  describeSync,
  parseSeriesLink,
  toWidgetPayload,
  widgetCount,
} from './widget';

type Tab = 'series' | 'episodes' | 'animes';
/** O que será removido (já com os episódios exatos) e aguarda confirmação. */
interface Pending {
  kind: 'series' | 'episodes';
  episodes: Episode[];
  seriesCount: number;
  /** Episódios que existem no histórico mas não estavam na lista carregada. */
  extra: number;
  /** Séries alvo (remoção de séries). */
  seriesIds: string[];
  /** O histórico pode ter mais episódios antigos além da janela que a API entrega. */
  capped: boolean;
  /** Episódios da série no catálogo que o histórico não lista (mais antigos que a janela). */
  catalogIds: string[];
}

const PAGE = 100;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

@Component({
  selector: 'app-root',
  imports: [DatePipe, DialogFocus, NgTemplateOutlet],
  templateUrl: './app.html',
})
export class App {
  private readonly cr = inject(CrunchyrollService);
  private readonly coverCache = inject(CoverCacheService);
  protected readonly plural = plural;
  protected readonly relative = (iso: string | null) => relativeTime(iso);
  protected readonly settings = inject(SettingsService);
  protected readonly diag = inject(DiagnosticsService);
  protected readonly update = inject(UpdateService);

  protected readonly loggedIn = computed(() => this.settings.session() !== null);
  protected readonly episodes = signal<Episode[]>([]);
  protected readonly loaded = signal(false);
  /** O histórico pode ter mais episódios do que o app consegue ver (limite escolhido ou da API). */
  protected readonly mayHaveMore = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);

  protected readonly loginBusy = signal(false);
  protected readonly loginError = signal<string | null>(null);

  protected readonly tab = signal<Tab>('series');
  /** Cada aba tem seus próprios filtros: o que se busca em Episódios não afeta Séries. */
  protected readonly seriesFilters = signal<Filters>({ ...EMPTY_FILTERS });
  protected readonly episodeFilters = signal<Filters>({ ...EMPTY_FILTERS });
  /** Filtros da aba ativa (o que a interface mostra e edita). */
  protected readonly filters = computed(() =>
    this.tab() === 'series' ? this.seriesFilters() : this.episodeFilters(),
  );
  /** Datas ao contrário (de depois de até): explica por que a lista fica vazia. */
  protected readonly dateRangeInverted = computed(() => {
    const f = this.filters();
    return !!f.from && !!f.to && f.from > f.to;
  });
  /** Título da série de onde veio a aba Episódios (mostra a faixa "← Todas as séries"). */
  protected readonly drillTitle = signal<string | null>(null);
  /** De onde veio Episódios (Séries ou Meses): é para onde o Voltar leva. */
  protected readonly drillOrigin = signal<Tab>('series');
  protected readonly filtersOpen = signal(false);
  protected readonly menuOpen = signal(false);
  protected readonly skeletons = [1, 2, 3, 4, 5, 6];
  /** Rolou o bastante para mostrar o botão "voltar ao topo". */
  protected readonly scrolled = signal(false);
  /** Posição de rolagem de cada aba, para voltar exatamente onde estava. */
  private readonly scrollPos: Record<Tab, number> = { series: 0, episodes: 0, animes: 0 };
  private pressTimer: ReturnType<typeof setTimeout> | null = null;
  private pressOrigin: { x: number; y: number } | null = null;
  private longPressed = false;
  private suppressClickUntil = 0;
  protected readonly sort = signal<SeriesSort>('recent');
  protected readonly limit = signal(PAGE);
  protected readonly selected = signal<ReadonlySet<string>>(new Set());
  protected readonly pending = signal<Pending | null>(null);
  protected readonly removing = signal(false);
  protected readonly selectedSeries = signal<ReadonlySet<string>>(new Set());
  /** Modo "Selecionar várias" da aba Séries: só então as caixinhas aparecem. */
  protected readonly selectMode = signal(false);
  /** Conferindo o histórico completo antes de mostrar a confirmação de remoção de séries. */
  protected readonly scanning = signal(false);
  protected readonly removeProgress = signal<{ done: number; total: number } | null>(null);
  protected readonly cancelRequested = signal(false);
  /** Texto mostrado na remoção entre uma rodada e outra. */
  protected readonly removePhase = signal('Removendo…');
  /** Verificação do Cloudflare pendente: mostra o botão para concluí-la. */
  protected readonly challenge = signal(false);

  protected readonly limits = EPISODE_LIMITS;
  protected readonly limitLabel = limitLabel;
  protected readonly staleOptions = [1, 3, 6, 12];
  protected readonly showDiag = signal(false);
  protected readonly showAdvanced = signal(false);
  protected readonly copied = signal(false);

  /** Capas oficiais por série (cache local + busca após carregar o histórico). */
  protected readonly covers = signal<Record<string, string>>(this.settings.loadCovers());

  protected readonly allSeries = computed(() => {
    const covers = this.covers();
    return groupBySeries(this.episodes()).map((s) => ({
      ...s,
      coverUrl: covers[s.seriesId] ?? s.coverUrl,
    }));
  });
  /** Fila "Continuar assistindo" da própria Crunchyroll (null = indisponível: usa o histórico). */
  private readonly watchlist = signal<ContinueItem[] | null>(this.settings.loadQueue());
  /**
   * "Continuar assistindo": a lista da Crunchyroll (próximo episódio de cada série, sem as terminadas),
   * ordenada pelo lançamento; se ela não estiver disponível, a fila montada a partir do histórico.
   */
  private readonly queueItems = computed<ContinueItem[]>(() => {
    const covers = this.covers();
    const base = this.watchlist() ?? continueWatching(this.episodes(), 30, this.nextStates());
    return base.map((c) => ({ ...c, coverUrl: c.coverUrl ?? covers[c.seriesId] ?? null }));
  });
  protected readonly continueItems = computed(() =>
    this.queueItems().slice(
      0,
      widgetCount(this.settings.widgetStyle(), this.settings.widgetSize()),
    ),
  );
  /** O que vai para os widgets da tela inicial (mesma ordem do "Continuar assistindo"). */
  private readonly widgetItems = computed(() => toWidgetPayload(this.queueItems()));
  private lastWidgetKey = '';
  private lastRefreshAt = 0;
  /** Sobe a cada logout: resposta atrasada de antes dele é descartada (não ressuscita a conta antiga). */
  private authEpoch = 0;
  /** Próximo episódio de cada série (plano B quando a lista da Crunchyroll não está disponível). */
  protected readonly nextStates = signal<Record<string, NextState>>(this.settings.loadNext());
  private resolvingQueue = false;
  private readonly queueFailedAt = new Map<string, number>();
  /** Série pedida por toque num widget; abre quando o histórico estiver carregado. */
  private readonly pendingSeries = signal<string | null>(null);
  // ---- aba Animes: o que você assiste por temporada ou por mês (você escolhe um dos dois) ----

  /** Temporada e gêneros de cada série (do catálogo), guardados no aparelho. */
  protected readonly seriesMeta = signal<Record<string, SeriesMeta>>(this.settings.loadMeta());
  /** Como agrupar: pela temporada de anime (padrão) ou pelo mês em que você assistiu. */
  protected readonly animeMode = signal<'season' | 'month'>('season');
  /** Mês escolhido ("2026-11" ou "all"); null = o mais recente com algo assistido. */
  private readonly monthSel = signal<string | null>(null);
  /** Temporada escolhida ("fall-2026" ou "?" = sem temporada); null = a mais recente. */
  private readonly seasonSel = signal<string | null>(null);
  protected readonly months = computed(() => monthsOf(this.episodes()));
  protected readonly activeMonth = computed<string | null>(() => {
    const sel = this.monthSel();
    const list = this.months();
    if (sel === ALL_MONTHS) return ALL_MONTHS;
    return sel && list.some((m) => m.key === sel) ? sel : (list[0]?.key ?? null);
  });
  /** Todas as séries do histórico, com a temporada de cada uma. */
  private readonly allAnimes = computed(() => {
    const meta = this.seriesMeta();
    const covers = this.covers();
    const seasons = seasonsBySeries(this.episodes(), meta);
    return seriesWatchedIn(this.episodes(), ALL_MONTHS).map((s) => ({
      ...s,
      coverUrl: covers[s.seriesId] ?? s.coverUrl,
      seasons: seasons.get(s.seriesId) ?? new Set<string>(),
    }));
  });
  protected readonly seasonOpts = computed(() => seasonOptions(this.allAnimes()));
  protected readonly activeSeason = computed<string | null>(() => {
    const sel = this.seasonSel();
    const list = this.seasonOpts();
    return sel && list.some((o) => o.key === sel) ? sel : (list[0]?.key ?? null);
  });
  /** A lista na tela: os animes da temporada escolhida ou os vistos no mês escolhido. */
  protected readonly animeShown = computed<(MonthSeries & { seasons: ReadonlySet<string> })[]>(
    () => {
      if (this.animeMode() === 'season') {
        const sel = this.activeSeason();
        if (sel === null) return [];
        return this.allAnimes().filter((i) =>
          sel === '?' ? i.seasons.size === 0 : i.seasons.has(sel),
        );
      }
      const month = this.activeMonth();
      if (!month) return [];
      const covers = this.covers();
      const seasons = seasonsBySeries(this.episodes(), this.seriesMeta());
      return seriesWatchedIn(this.episodes(), month).map((s) => ({
        ...s,
        coverUrl: covers[s.seriesId] ?? s.coverUrl,
        seasons: seasons.get(s.seriesId) ?? new Set<string>(),
      }));
    },
  );
  /** Nome do que está sendo mostrado: "Outono 2026" ou "novembro de 2026". */
  private readonly animeScope = computed(() => {
    if (this.animeMode() === 'season') {
      const key = this.activeSeason();
      return key ? seasonLabel(key) : '';
    }
    const month = this.activeMonth();
    return month === ALL_MONTHS ? 'todo o histórico' : monthLabel(month ?? '', true);
  });
  protected readonly animeSummary = computed(() => {
    const n = plural(this.animeShown().length, 'anime', 'animes');
    return this.animeMode() === 'season'
      ? `${n} que você acompanha em ${this.animeScope()}`
      : `${n} em ${this.animeScope()}`;
  });
  /** O período escolhido começa antes do que o app enxerga do histórico: pode estar incompleto. */
  protected readonly animeGap = computed(() => {
    const from = this.coverageFrom();
    if (from === null || !this.mayHaveMore()) return null;
    let start = 0;
    if (this.animeMode() === 'season') {
      const key = this.activeSeason();
      start = key && key !== '?' ? seasonStart(key) : 0;
    } else {
      const month = this.activeMonth();
      start = month && month !== ALL_MONTHS ? monthStart(month) : 0;
    }
    return start !== 0 && start < from ? from : null;
  });
  protected readonly monthLabel = monthLabel;
  protected readonly exportingPdf = signal(false);

  /**
   * Exporta em PDF a lista que está na tela (temporada ou mês escolhido): no celular abre a impressão
   * do Android ("Salvar como PDF"); no navegador abre uma janela e chama o diálogo de impressão.
   */
  protected async exportAnimesPdf(): Promise<void> {
    const items = this.animeShown();
    if (items.length === 0 || this.exportingPdf()) return;
    const scope = this.animeScope();
    const title =
      this.animeMode() === 'season'
        ? `Animes da temporada ${scope}`
        : `Animes assistidos em ${scope}`;
    const html = buildAnimeListHtml({
      title,
      subtitle: this.animeSummary(),
      items: items.map((i) => ({ title: i.title, coverUrl: i.coverUrl })),
      generatedAt: new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }),
    });
    const name = pdfFileName(title);
    this.exportingPdf.set(true);
    try {
      if (Capacitor.isNativePlatform()) {
        await PdfPrint.print({ html, title: name });
        this.notice.set('Na tela de impressão, escolha "Salvar como PDF".');
      } else {
        const w = window.open('', '_blank');
        if (!w) throw new Error('janela bloqueada');
        w.document.write(html);
        w.document.close();
        w.focus();
        setTimeout(() => w.print(), 600);
        this.notice.set('Na janela de impressão, escolha "Salvar como PDF".');
      }
    } catch {
      this.notice.set('Não consegui preparar o PDF.');
    } finally {
      this.exportingPdf.set(false);
    }
  }

  protected setAnimeMode(mode: 'season' | 'month'): void {
    this.animeMode.set(mode);
  }
  protected selectMonth(key: string): void {
    this.monthSel.set(key);
  }
  protected selectSeason(key: string): void {
    this.seasonSel.set(key);
  }

  protected readonly widgetStyles = WIDGET_STYLES;
  protected readonly widgetSizes = WIDGET_SIZES;
  protected readonly widgetStyleLabel = WIDGET_STYLE_LABEL;
  protected readonly widgetSizeLabel = WIDGET_SIZE_LABEL;
  protected readonly widgetCfgOpen = signal(false);
  protected readonly carouselCard = computed(() => CAROUSEL_CARD[this.settings.widgetSize()]);
  protected readonly listThumb = computed(() => LIST_THUMB[this.settings.widgetSize()]);
  protected readonly heroShape = computed(() => HERO_SHAPE[this.settings.widgetSize()]);
  protected readonly heroRailCard = computed(() => HERO_RAIL_CARD[this.settings.widgetSize()]);
  protected setWidgetStyle(v: WidgetStyle): void {
    this.settings.setWidgetStyle(v);
  }
  protected setWidgetSize(v: WidgetSize): void {
    this.settings.setWidgetSize(v);
  }
  protected readonly visibleSeries = computed(() =>
    filterSeries(this.allSeries(), this.seriesFilters(), this.sort()),
  );
  protected readonly visibleEpisodes = computed(() =>
    filterEpisodes(this.episodes(), this.episodeFilters()),
  );
  protected readonly shownEpisodes = computed(() => this.visibleEpisodes().slice(0, this.limit()));
  /** Filtros ativos além da busca por texto (vira o número no botão "Filtros"). */
  protected readonly activeFilterCount = computed(() => {
    const f = this.filters();
    return [f.from, f.to, f.epMin, f.epMax, f.olderThanMonths].filter((v) => v !== '' && v !== null)
      .length;
  });
  /** Há uma barra de ação fixa embaixo (seleção): o botão "topo" sobe para não ficar por cima. */
  protected readonly actionBarVisible = computed(
    () =>
      (this.tab() === 'episodes' && this.selected().size > 0) ||
      (this.tab() === 'series' && this.selectedSeries().size > 0),
  );
  /** Desde quando o app enxerga o histórico (data do episódio mais antigo que conhece). */
  protected readonly coverageFrom = computed(() => coverageStart(this.episodes()));
  /** Filtro pede algo mais antigo do que o app enxerga: série antiga não apareceria. */
  protected readonly coverageGapAt = computed(() =>
    coverageGap(this.episodes(), this.mayHaveMore(), this.filters()),
  );
  protected readonly probing = signal(false);
  protected readonly hasFilters = computed(() => {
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

  protected readonly pendingText = computed(() => {
    const p = this.pending();
    if (!p) return '';
    const n = p.episodes.length;
    const what = plural(n, 'episódio', 'episódios');
    const verb = n === 1 ? 'será apagado' : 'serão apagados';
    const name = p.kind === 'series' && p.seriesCount === 1 ? p.episodes[0]?.seriesTitle : null;
    let text =
      p.kind === 'series'
        ? `${name ? `"${name}": ` : ''}${what} de ${plural(p.seriesCount, 'série', 'séries')} ${verb} do histórico.`
        : `${what} ${verb} do histórico.`;
    if (p.extra > 0) text += ` Inclui ${p.extra} que não estavam na lista carregada.`;
    if (p.catalogIds.length > 0) {
      text += ` A Crunchyroll mostra só os episódios mais recentes do histórico; por isso o app também limpa pelo catálogo até ${plural(p.catalogIds.length, 'episódio mais antigo', 'episódios mais antigos')} dessas séries.`;
    } else if (p.capped) {
      text += ' Se houver mais antigos, o app repete a remoção até acabar.';
    }
    return text;
  });

  constructor() {
    // Some sozinho o aviso de sucesso depois de alguns segundos.
    effect((onCleanup) => {
      if (this.notice() === null) return;
      const t = setTimeout(() => this.notice.set(null), 8000);
      onCleanup(() => clearTimeout(t));
    });
    // Botão Voltar do Android (e evento equivalente para testes/navegador).
    if (Capacitor.isNativePlatform()) void CapApp.addListener('backButton', () => this.onBack());
    document.addEventListener('crunchysync:back', () => this.onBack());
    let ticking = false;
    window.addEventListener(
      'scroll',
      () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => {
          this.scrolled.set(window.scrollY > window.innerHeight * 1.5);
          ticking = false;
        });
      },
      { passive: true },
    );
    // Widgets da tela inicial: manda a lista sempre que ela muda; esvazia ao sair da conta.
    effect(() => {
      if (!Capacitor.isNativePlatform()) return;
      if (!this.loggedIn()) {
        if (this.lastWidgetKey !== 'cleared') {
          this.lastWidgetKey = 'cleared';
          void HomeWidget.clear().catch(() => (this.lastWidgetKey = ''));
        }
        return;
      }
      if (!this.loaded()) return;
      const items = this.widgetItems();
      const cfg = this.settings.config();
      const config: WidgetSyncConfig = {
        baseUrl: cfg.baseUrl,
        basicAuth: cfg.basicAuth,
        historyPath: cfg.historyPath,
        watchlistPath: cfg.watchlistPath,
        seasonsPath: cfg.seasonsPath,
        episodesPath: cfg.episodesPath,
        locale: cfg.locale,
        accountId: this.settings.session()?.accountId ?? null,
        deviceId: this.settings.deviceId,
      };
      const key = JSON.stringify([items, config]);
      if (key === this.lastWidgetKey) return;
      this.lastWidgetKey = key;
      // `config` deixa o Android atualizar os widgets sozinho, sem o app aberto.
      void HomeWidget.update({ items, config, next: this.nextStates() })
        .then(() => HomeWidget.syncStatus())
        .then((st) => this.diag.log(`widgets: ${describeSync(st)}`))
        .catch(() => (this.lastWidgetKey = ''));
    });
    // Toque num widget: crunchysync://series/<id> abre os episódios da série.
    if (Capacitor.isNativePlatform()) {
      void CapApp.addListener('appUrlOpen', (e) => this.onLink(e.url));
      void CapApp.getLaunchUrl().then((r) => this.onLink(r?.url));
    }
    document.addEventListener('crunchysync:link', (e) => this.onLink((e as CustomEvent).detail));
    effect(() => {
      const id = this.pendingSeries();
      if (id === null || !this.loaded()) return;
      this.pendingSeries.set(null);
      const s = this.allSeries().find((x) => x.seriesId === id);
      if (s) {
        this.menuOpen.set(false);
        this.showSeriesEpisodes(s.seriesId, s.title);
      }
    });
    void this.coverCache.init(); // lê as capas do disco (também num primeiro login)
    void this.update.check(); // Ao voltar ao app (vindo de outro), confere de novo se há versão nova.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      void this.update.checkIfDue();
      this.refreshIfStale();
    });
    // Carrega a última lista guardada mesmo sem sessão (expirou): o novo login não perde o que o
    // app acumulou além da janela da Crunchyroll. Só "Sair da conta" apaga.
    const cached = this.settings.loadHistoryCache();
    if (cached.length > 0) this.episodes.set(cached);
    if (this.loggedIn()) {
      // Mostra na hora a última lista guardada e atualiza por trás.
      if (cached.length > 0) this.loaded.set(true);
      void this.refresh();
    }
  }

  // ---- sessão ----

  protected async login(): Promise<void> {
    this.loginBusy.set(true);
    this.loginError.set(null);
    try {
      await this.cr.login();
      await this.refresh();
    } catch (e) {
      this.loginError.set(e instanceof Error ? e.message : 'Falha no login.');
    } finally {
      this.loginBusy.set(false);
    }
  }

  protected async logout(): Promise<void> {
    this.authEpoch++;
    await this.cr.logout();
    this.settings.clearHistoryCache();
    this.settings.clearNext();
    this.settings.saveQueue(null);
    this.watchlist.set(null);
    this.nextStates.set({});
    this.episodes.set([]);
    this.loaded.set(false);
    this.selected.set(new Set());
    this.selectedSeries.set(new Set());
    this.error.set(null);
    this.loginError.set(null);
    this.challenge.set(false);
    this.drillTitle.set(null);
    this.seriesFilters.set({ ...EMPTY_FILTERS });
    this.episodeFilters.set({ ...EMPTY_FILTERS });
    this.selectMode.set(false);
    this.tab.set('series');
  }

  /** Abre o site para concluir a verificação do Cloudflare e tenta de novo. */
  protected async resolveChallenge(): Promise<void> {
    await this.cr.openVerification();
    this.challenge.set(false);
    this.error.set(null);
    await this.refresh();
  }

  // ---- dados ----

  protected async refresh(): Promise<void> {
    const epoch = this.authEpoch;
    this.loading.set(true);
    this.error.set(null);
    try {
      const scan = await this.cr.scanHistory(this.settings.maxEpisodes());
      if (epoch !== this.authEpoch) return; // saiu da conta durante a carga
      // O que saiu da janela da API continua guardado no aparelho (histórico acumulado).
      if (scan.episodes.length === 0 && this.episodes().length > 0) {
        this.notice.set('A Crunchyroll devolveu o histórico vazio: mantive o último guardado.');
      }
      // O acumulado só vale para a mesma conta; outra conta começa do zero.
      const owner = this.settings.historyOwner();
      const account = this.settings.session()?.accountId;
      const archive = !owner || !account || owner === account ? this.episodes() : [];
      this.episodes.set(mergeArchive(scan.episodes, archive, scan.capped, ARCHIVE_MAX));
      this.mayHaveMore.set(scan.capped);
      this.settings.saveHistoryCache(this.episodes());
      this.lastRefreshAt = Date.now();
      this.loaded.set(true);
      this.selected.set(new Set());
      this.selectedSeries.set(new Set());
      void this.loadCovers();
      void this.loadWatchlist();
      void this.resolveQueue();
    } catch (e) {
      if (epoch === this.authEpoch) this.handleError(e);
    } finally {
      this.loading.set(false);
    }
  }

  /**
   * Para as séries vistas mais recentemente cujo último episódio já terminou, procura o próximo
   * episódio lançado no catálogo. Sem próximo (série terminada ou em dia), a série sai da fila.
   * Resultados ficam guardados; falhas deixam a série na fila e tentam de novo mais tarde.
   */
  private async resolveQueue(): Promise<void> {
    if (this.resolvingQueue) return;
    this.resolvingQueue = true;
    const epoch = this.authEpoch;
    try {
      const now = Date.now();
      const states = this.nextStates();
      const todo = latestPerSeries(this.episodes())
        .slice(0, QUEUE_CANDIDATES)
        .filter(
          (e) =>
            isWatched(e) &&
            needsResolve(states[e.seriesId], e.episodeId, now, NEXT_TTL_MS, NEXT_TTL_EMPTY_MS) &&
            now - (this.queueFailedAt.get(e.seriesId) ?? 0) > NEXT_RETRY_MS,
        );
      const worker = async (): Promise<void> => {
        for (let e = todo.shift(); e; e = todo.shift()) {
          try {
            const next = await this.cr.resolveNext(e);
            if (next === undefined) {
              this.queueFailedAt.set(e.seriesId, Date.now());
              continue;
            }
            const entry: NextState = { forEpisodeId: e.episodeId, next, checkedAt: Date.now() };
            this.nextStates.update((cur) => ({ ...cur, [e.seriesId]: entry }));
            this.settings.saveNext(this.nextStates()); // guarda já: uma série lenta não atrasa as outras
          } catch (err) {
            if (err instanceof SessionExpiredError) {
              todo.length = 0;
              this.handleError(err);
              return;
            }
            this.queueFailedAt.set(e.seriesId, Date.now());
          }
        }
      };
      await Promise.all(Array.from({ length: QUEUE_CONCURRENCY }, () => worker()));
      if (epoch !== this.authEpoch) return;
      // Guarda só as séries que ainda estão no histórico.
      const alive = new Set(this.episodes().map((x) => x.seriesId));
      const pruned = Object.fromEntries(
        Object.entries(this.nextStates()).filter(([id]) => alive.has(id)),
      );
      this.settings.saveNext(pruned);
    } finally {
      this.resolvingQueue = false;
    }
  }

  /** Busca a lista "Continuar assistindo" da Crunchyroll; sem ela, vale a fila montada do histórico. */
  private async loadWatchlist(): Promise<void> {
    const epoch = this.authEpoch;
    try {
      const items = await this.cr.getWatchlist();
      if (epoch !== this.authEpoch) return;
      if (items !== null) {
        this.watchlist.set(items);
        this.settings.saveQueue(items);
      }
    } catch (e) {
      if (epoch === this.authEpoch) this.handleError(e);
    }
  }

  private async loadCovers(): Promise<void> {
    const epoch = this.authEpoch;
    const known = this.covers();
    const meta = this.seriesMeta();
    // Uma só consulta ao catálogo traz capa, temporada e gêneros das séries que faltam.
    const missing = this.allSeries()
      .map((s) => s.seriesId)
      .filter((id) => !known[id] || !meta[id] || meta[id].tags === undefined);
    if (missing.length > 0) {
      try {
        const found = await this.cr.getSeriesInfo(missing);
        if (epoch !== this.authEpoch) return;
        if (Object.keys(found.covers).length > 0) {
          const merged = { ...this.covers(), ...found.covers };
          this.covers.set(merged);
          this.settings.saveCovers(merged);
        }
        if (Object.keys(found.meta).length > 0) {
          const merged = { ...this.seriesMeta(), ...found.meta };
          this.seriesMeta.set(merged);
          this.settings.saveMeta(merged);
        }
      } catch (e) {
        this.handleError(e);
      }
    }
    this.logDataSummary();
    // Guarda as capas no aparelho: na próxima vez abrem na hora e sem baixar de novo.
    const urls: Record<string, string> = {};
    for (const s of this.allSeries()) if (s.coverUrl) urls[s.seriesId] = s.coverUrl;
    void this.coverCache.sync(urls);
  }

  /** Registra no Diagnóstico o que a Crunchyroll entregou (só números), para achar o que falta. */
  private logDataSummary(): void {
    const eps = this.episodes();
    if (eps.length === 0) return;
    const times = eps.map((e) => Date.parse(e.watchedAt ?? '')).filter((t) => !Number.isNaN(t));
    const day = (t: number) => new Date(t).toLocaleDateString('pt-BR');
    const series = new Set(eps.map((e) => e.seriesId));
    const meta = this.seriesMeta();
    const withMeta = [...series].filter((id) => meta[id]).length;
    const withSeason = [...series].filter((id) => meta[id]?.season).length;
    const withAired = eps.filter((e) => e.airedAt).length;
    const seasons = this.seasonOpts()
      .slice(0, 4)
      .map((o) => `${o.label} ${o.animes}`)
      .join(', ');
    this.diag.log(
      `dados: ${eps.length} episódios de ${series.size} séries` +
        (times.length
          ? ` (de ${day(Math.min(...times))} a ${day(Math.max(...times))}; a Crunchyroll só entrega os mais recentes${this.mayHaveMore() ? ': pode haver mais antigos' : ''})`
          : '') +
        `; com data de lançamento: ${withAired}; catálogo: ${withMeta} séries, ${withSeason} com temporada; animes por temporada: ${seasons || 'nenhuma'}`,
    );
  }

  /** Abre o episódio no aplicativo da Crunchyroll (no navegador, se o app não estiver instalado). */
  protected async openEpisode(episodeId: string): Promise<void> {
    try {
      if (Capacitor.isNativePlatform()) {
        const r = await ExternalLink.openEpisode({ episodeId });
        if (!r.app) this.notice.set('Aplicativo da Crunchyroll não encontrado: abri no navegador.');
      } else {
        window.open(episodeUrl(episodeId), '_blank', 'noopener');
      }
    } catch {
      this.notice.set('Não consegui abrir o episódio na Crunchyroll.');
    }
  }

  private onLink(url: string | null | undefined): void {
    const id = parseSeriesLink(url);
    if (id !== null) this.pendingSeries.set(id);
  }

  /**
   * Ao voltar para o app (por exemplo, depois de assistir na Crunchyroll), atualiza sozinho se a
   * lista tem mais de 3 minutos; não mexe se você está no meio de uma seleção ou remoção.
   */
  private refreshIfStale(): void {
    const idle =
      !this.loading() &&
      !this.removing() &&
      !this.scanning() &&
      !this.pending() &&
      !this.selectMode() &&
      this.selected().size === 0;
    if (this.loggedIn() && idle && Date.now() - this.lastRefreshAt > 3 * 60_000) {
      void this.refresh();
    }
  }

  /** Imagem do cartão do "Continuar assistindo": miniatura do episódio ou capa da série. */
  protected continueSrc(c: { seriesId: string; coverUrl: string | null }): string | null {
    return this.coverCache.ready() ? (this.coverSrc(c) ?? c.coverUrl) : null;
  }

  /** Endereço da capa: o arquivo salvo no aparelho, ou o remoto se ainda não foi baixado. */
  protected coverSrc(s: { seriesId: string; coverUrl: string | null }): string | null {
    if (!this.coverCache.ready()) return null;
    return this.coverCache.local()[keyOf(s.seriesId)] ?? s.coverUrl;
  }

  /** Confere o histórico COMPLETO e monta a lista exata de episódios das séries a remover. */
  protected async startSeriesRemoval(seriesIds: string[]): Promise<void> {
    if (seriesIds.length === 0 || this.scanning()) return;
    this.scanning.set(true);
    this.error.set(null);
    try {
      const { episodes: all, capped } = await this.cr.scanHistory(FULL_SCAN_LIMIT);
      const episodes = episodesOfSeries(all, seriesIds);
      // Se a API não entregou o histórico inteiro, os episódios mais antigos das séries podem
      // estar fora da lista: pega os IDs pelo catálogo para apagá-los também.
      let catalogIds: string[] = [];
      if (capped) {
        const known = new Set(episodes.map((e) => e.episodeId));
        const fromCatalog: string[] = [];
        for (const id of seriesIds) fromCatalog.push(...(await this.cr.getCatalogEpisodeIds(id)));
        catalogIds = [...new Set(fromCatalog)].filter((id) => !known.has(id));
      }
      if (episodes.length === 0 && catalogIds.length === 0) {
        this.notice.set('Nada a remover: essas séries já não estão no histórico.');
        return;
      }
      const loaded = new Set(this.episodes().map((e) => e.episodeId));
      const extra = episodes.filter((e) => !loaded.has(e.episodeId)).length;
      this.pending.set({
        kind: 'series',
        episodes,
        seriesCount: seriesIds.length,
        extra,
        seriesIds: [...seriesIds],
        capped,
        catalogIds,
      });
    } catch (e) {
      this.handleError(e);
    } finally {
      this.scanning.set(false);
    }
  }

  protected removeSelectedSeries(): void {
    void this.startSeriesRemoval([...this.selectedSeries()]);
  }

  protected removeSelected(): void {
    const ids = this.selected();
    const episodes = this.visibleEpisodes().filter((e) => ids.has(e.episodeId));
    if (episodes.length === 0) return;
    this.pending.set({
      kind: 'episodes',
      episodes,
      seriesCount: 0,
      extra: 0,
      seriesIds: [],
      capped: false,
      catalogIds: [],
    });
  }

  protected closePending(): void {
    if (!this.removing()) this.pending.set(null);
  }

  protected cancelRemoval(): void {
    this.cancelRequested.set(true);
  }

  protected async confirmRemoval(): Promise<void> {
    const p = this.pending();
    if (!p || this.removing()) return;
    this.removing.set(true);
    this.cancelRequested.set(false);
    this.error.set(null);
    const deletedAll = new Set<string>(); // a Crunchyroll confirmou (204)
    const goneAll = new Set<string>(); // saíram do histórico (204) ou já não existiam (404)
    let failedCount = 0;
    let cancelled = false;
    let leftover = 0; // ainda listados no histórico depois de apagar
    let verified = p.kind !== 'series';
    let batch = [...p.episodes.map((e) => e.episodeId), ...p.catalogIds];
    const attempted = new Set(batch);
    let stillListed = new Set<string>();
    try {
      for (let round = 1; ; round++) {
        this.removePhase.set('Removendo…');
        this.removeProgress.set({ done: 0, total: batch.length });
        const out = await this.cr.deleteEpisodes(batch, {
          onProgress: (done, total) => this.removeProgress.set({ done, total }),
          isCancelled: () => this.cancelRequested(),
        });
        out.deleted.forEach((id) => {
          deletedAll.add(id);
          goneAll.add(id);
        });
        out.missing?.forEach((id) => goneAll.add(id));
        failedCount += out.failed.length;
        cancelled = !!out.cancelled;
        if (out.expired) throw new SessionExpiredError('Sessão expirada'); // o `finally` ainda reflete o que foi apagado
        if (p.kind !== 'series' || cancelled) break;
        // Confere o resultado de verdade: a Crunchyroll pode demorar a refletir e, depois de
        // apagar os recentes, os mais antigos das séries "sobem" para dentro da janela da API.
        this.removeProgress.set(null);
        this.removePhase.set('Conferindo se tudo saiu do histórico…');
        await sleep(1500);
        let again;
        try {
          again = await this.cr.scanHistory(FULL_SCAN_LIMIT);
        } catch (e) {
          if (e instanceof SessionExpiredError) throw e;
          break; // não deu para conferir; o aviso final diz isso
        }
        verified = true;
        const listed = episodesOfSeries(again.episodes, p.seriesIds);
        stillListed = new Set(listed.map((e) => e.episodeId));
        leftover = listed.length;
        const fresh = listed.filter((e) => !attempted.has(e.episodeId));
        if (fresh.length === 0 || round >= MAX_REMOVE_ROUNDS) break;
        batch = fresh.map((e) => e.episodeId);
        batch.forEach((id) => attempted.add(id));
      }
      const n = deletedAll.size;
      this.notice.set(
        cancelled
          ? `Cancelado: ${plural(n, 'episódio removido', 'episódios removidos')}.`
          : failedCount
            ? `${n} removidos; ${failedCount} falharam. Veja o Diagnóstico.`
            : leftover > 0
              ? `${n} removidos, mas ${leftover} ainda aparecem no histórico da Crunchyroll. Atualize daqui a pouco; se continuar, abra o Diagnóstico.`
              : n === 0
                ? 'Esses episódios já não estavam no histórico.'
                : p.kind === 'series' && verified
                  ? `${plural(n, 'episódio removido', 'episódios removidos')}. Conferido: nada restou dessas séries no histórico.`
                  : `${plural(n, 'episódio removido', 'episódios removidos')}.`,
      );
    } catch (e) {
      this.handleError(e);
      if (e instanceof SessionExpiredError && deletedAll.size > 0) {
        this.notice.set(
          `A sessão expirou no meio: ${plural(deletedAll.size, 'episódio removido', 'episódios removidos')}; o restante continua no histórico. Entre de novo e repita a remoção.`,
        );
      }
    } finally {
      // Reflete na tela o que saiu do histórico, mesmo se algo falhou no meio.
      stillListed.forEach((id) => goneAll.delete(id)); // a Crunchyroll ainda lista: continua visível
      if (goneAll.size > 0) {
        this.episodes.update((list) => list.filter((e) => !goneAll.has(e.episodeId)));
        this.settings.saveHistoryCache(this.episodes());
        // A fila "Continuar assistindo" (e os widgets) não pode seguir mostrando o que acabou de sair.
        const queue = this.watchlist();
        if (queue) {
          const left = queue.filter(
            (c) =>
              !goneAll.has(c.episodeId) &&
              !(p.kind === 'series' && p.seriesIds.includes(c.seriesId)),
          );
          if (left.length !== queue.length) {
            this.watchlist.set(left);
            this.settings.saveQueue(left);
          }
        }
        this.selected.update((s) => new Set([...s].filter((id) => !goneAll.has(id))));
        const alive = new Set(this.allSeries().map((s) => s.seriesId));
        this.selectedSeries.update((s) => new Set([...s].filter((id) => alive.has(id))));
      }
      if (p.kind === 'series') {
        // Cancelada ou concluída: não sobra seleção "fantasma" nem a barra de remover sem saída.
        this.selectMode.set(false);
        this.selectedSeries.set(new Set());
      }
      this.removing.set(false);
      this.removeProgress.set(null);
      this.pending.set(null);
    }
  }

  protected readonly syncingWidgets = signal(false);

  /** Roda a atualização em segundo plano dos widgets agora e registra o resultado no Diagnóstico. */
  protected async syncWidgetsNow(): Promise<void> {
    if (this.syncingWidgets()) return;
    if (!Capacitor.isNativePlatform()) {
      this.diag.log('widgets: a atualização em segundo plano só existe no aplicativo instalado');
      return;
    }
    this.syncingWidgets.set(true);
    try {
      this.diag.log(`widgets: ${describeSync(await HomeWidget.syncNow())}`);
    } catch (e) {
      this.diag.log(`widgets: falhou (${(e as Error).message})`);
    } finally {
      this.syncingWidgets.set(false);
    }
  }

  /** Sonda de leitura: registra no Diagnóstico a forma das respostas de endpoints candidatos. */
  protected async probeApi(): Promise<void> {
    if (this.probing()) return;
    this.probing.set(true);
    try {
      const first = this.episodes()[0];
      await this.cr.probeApi({
        episodeIds: this.episodes()
          .slice(0, 3)
          .map((e) => e.episodeId),
        seriesId: first?.seriesId ?? null,
      });
    } catch (e) {
      this.handleError(e);
    } finally {
      this.probing.set(false);
    }
  }

  // ---- filtros e seleção ----

  protected setFilter(patch: Partial<Filters>): void {
    const target = this.tab() === 'series' ? this.seriesFilters : this.episodeFilters;
    target.update((f) => ({ ...f, ...patch }));
    this.limit.set(PAGE);
    if (this.tab() === 'episodes') this.pruneSelection();
  }

  /** Tira da seleção o que o filtro atual esconde: a barra só remove o que a tela mostra. */
  private pruneSelection(): void {
    const visible = new Set(this.visibleEpisodes().map((e) => e.episodeId));
    this.selected.update((s) => new Set([...s].filter((id) => visible.has(id))));
  }

  protected setNumber(key: 'epMin' | 'epMax', raw: string): void {
    const n = raw.trim() === '' ? null : Number(raw);
    this.setFilter({ [key]: n !== null && Number.isFinite(n) ? n : null });
  }

  protected setMaxEpisodes(raw: string): void {
    const n = Number(raw);
    if (!EPISODE_LIMITS.includes(n) || n === this.settings.maxEpisodes()) return;
    this.settings.setMaxEpisodes(n);
    void this.refresh();
  }

  protected setStale(raw: string): void {
    const n = Number(raw);
    this.setFilter({ olderThanMonths: raw === '' || !Number.isFinite(n) ? null : n });
  }

  protected clearFilters(): void {
    if (this.tab() === 'series') {
      this.seriesFilters.set({ ...EMPTY_FILTERS });
    } else {
      this.episodeFilters.set({ ...EMPTY_FILTERS });
      this.drillTitle.set(null);
      this.pruneSelection();
    }
    this.limit.set(PAGE);
  }

  protected toggle(id: string): void {
    this.selected.update((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected toggleSeries(id: string): void {
    this.selectedSeries.update((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected clearSeriesSelection(): void {
    this.selectedSeries.set(new Set());
  }

  protected toggleSelectMode(): void {
    this.selectMode.update((v) => !v);
    this.selectedSeries.set(new Set());
  }

  protected selectAllVisible(): void {
    this.selected.set(new Set(this.visibleEpisodes().map((e) => e.episodeId)));
  }

  protected clearSelection(): void {
    this.selected.set(new Set());
  }

  /** Abre Episódios já filtrado pela série, com a faixa "← Todas as séries" para voltar. */
  protected showSeriesEpisodes(seriesId: string, title: string): void {
    this.scrollPos[this.tab()] = window.scrollY;
    this.drillOrigin.set(this.tab() === 'animes' ? 'animes' : 'series');
    this.episodeFilters.set({ ...EMPTY_FILTERS, seriesId });
    this.drillTitle.set(title);
    this.selected.set(new Set());
    this.filtersOpen.set(false);
    this.limit.set(PAGE);
    this.scrollPos.episodes = 0;
    this.tab.set('episodes');
    this.restoreScroll(0);
  }

  protected setTab(t: Tab): void {
    if (t === this.tab()) return;
    if (this.drillTitle() !== null && t !== 'episodes') return this.backToSeries(t);
    this.scrollPos[this.tab()] = window.scrollY;
    this.filtersOpen.set(false);
    this.tab.set(t);
    this.restoreScroll(this.scrollPos[t]);
  }

  /** Sai de Episódios (aberto por uma série) para a aba de origem, desfazendo o filtro da série. */
  protected backToSeries(to?: Tab): void {
    const drilling = this.drillTitle() !== null;
    // A origem só vale enquanto há uma série aberta; fora disso o Voltar sempre vai para Séries.
    to ??= drilling ? this.drillOrigin() : 'series';
    if (drilling) this.episodeFilters.set({ ...EMPTY_FILTERS });
    this.scrollPos[this.tab()] = window.scrollY;
    this.drillTitle.set(null);
    this.filtersOpen.set(false);
    const target: Tab = to === 'episodes' ? 'series' : to;
    this.tab.set(target);
    this.restoreScroll(this.scrollPos[target]);
  }

  /** Rola depois que a aba nova for desenhada (senão a página ainda está curta demais). */
  private restoreScroll(y: number): void {
    requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo({ top: y })));
  }

  protected scrollToTop(): void {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  }

  // ---- pressionar e segurar uma capa para começar a selecionar ----

  protected pressStart(ev: PointerEvent, seriesId: string): void {
    if (this.selectMode()) return;
    this.pressOrigin = { x: ev.clientX, y: ev.clientY };
    this.pressTimer = setTimeout(() => {
      this.pressTimer = null;
      this.longPressed = true;
      this.selectMode.set(true);
      this.selectedSeries.set(new Set([seriesId]));
      try {
        navigator.vibrate?.(30);
      } catch {
        /* sem vibração */
      }
    }, 500);
  }

  protected pressMove(ev: PointerEvent): void {
    if (!this.pressTimer || !this.pressOrigin) return;
    if (Math.hypot(ev.clientX - this.pressOrigin.x, ev.clientY - this.pressOrigin.y) > 10) {
      this.pressCancel();
    }
  }

  protected pressCancel(): void {
    if (this.pressTimer) clearTimeout(this.pressTimer);
    this.pressTimer = null;
    if (this.longPressed) {
      // o clique que encerra o "segurar" não pode desmarcar a série recém-marcada
      this.longPressed = false;
      this.suppressClickUntil = Date.now() + 250;
    }
  }

  /** Toque no card: em modo seleção marca/desmarca; fora dele abre os episódios da série. */
  protected cardClick(seriesId: string, title: string): void {
    if (Date.now() < this.suppressClickUntil) return;
    if (this.selectMode()) this.toggleSeries(seriesId);
    else this.showSeriesEpisodes(seriesId, title);
  }

  // ---- menu, diagnóstico e botão Voltar ----

  protected openDiagnostics(): void {
    this.menuOpen.set(false);
    this.showDiag.set(true);
    window.scrollTo({ top: 0 });
  }

  protected async doLogout(): Promise<void> {
    this.menuOpen.set(false);
    await this.logout();
  }

  /** Decide o que o Voltar faz (ver navigation.ts) e aplica. */
  private onBack(): void {
    const state: BackState = {
      updateOpen: this.update.available() !== null,
      updateBusy: this.update.progress() !== null,
      scanning: this.scanning(),
      removing: this.removing(),
      pendingOpen: this.pending() !== null,
      menuOpen: this.menuOpen(),
      diagOpen: this.showDiag(),
      filtersOpen: this.filtersOpen(),
      selectMode: this.selectMode(),
      episodesSelected: this.selected().size,
      tab: this.tab(),
    };
    switch (backAction(state)) {
      case 'closeUpdate':
        return this.update.dismiss();
      case 'closePending':
        return this.closePending();
      case 'closeMenu':
        return this.menuOpen.set(false);
      case 'closeDiag':
        return this.showDiag.set(false);
      case 'closeFilters':
        return this.filtersOpen.set(false);
      case 'exitSelectMode':
        return this.toggleSelectMode();
      case 'clearEpisodeSelection':
        return this.clearSelection();
      case 'toSeries':
        return this.backToSeries();
      case 'exit':
        if (Capacitor.isNativePlatform()) void CapApp.exitApp();
        return;
      default:
        return; // 'consume': há uma operação em andamento
    }
  }

  // ---- configuração e diagnóstico ----

  protected saveConfig(values: Partial<Record<keyof ApiConfig, string>>): void {
    if (values.baseUrl !== undefined && !isCrunchyrollUrl(values.baseUrl)) {
      this.notice.set('URL base inválida: use https://www.crunchyroll.com (só crunchyroll.com).');
      return;
    }
    this.settings.setConfig({ ...this.settings.config(), ...values });
    this.notice.set('Configurações salvas.');
  }

  protected async copyLog(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.diag.asText());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      /* sem permissão de clipboard: o usuário pode tirar print do log */
    }
  }

  private handleError(e: unknown): void {
    if (e instanceof SessionExpiredError) {
      // O histórico guardado fica (só aparece depois de entrar de novo); fecha o Diagnóstico para o
      // aviso e o botão Entrar ficarem à vista.
      this.loaded.set(false);
      this.showDiag.set(false);
      this.loginError.set('Sua sessão expirou. Entre novamente.');
    } else if (e instanceof ApiError) {
      this.error.set(e.message);
      this.challenge.set(e.code === 'CHALLENGE');
    } else {
      this.error.set('Erro inesperado. Veja o Diagnóstico.');
    }
  }
}
