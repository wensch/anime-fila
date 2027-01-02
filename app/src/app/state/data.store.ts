import { Injectable, computed, inject, signal } from '@angular/core';
import { keyOf } from '../cover-cache';
import { CoverCacheService } from '../cover-cache.service';
import { ApiError, CrunchyrollService, SessionExpiredError } from '../crunchyroll.service';
import { DiagnosticsService } from '../diagnostics.service';
import {
  ARCHIVE_MAX,
  NEXT_RETRY_MS,
  NEXT_TTL_EMPTY_MS,
  NEXT_TTL_MS,
  QUEUE_CANDIDATES,
  QUEUE_CONCURRENCY,
} from '../endpoints';
import {
  ContinueItem,
  continueWatching,
  coverageStart,
  groupBySeries,
  isWatched,
  latestPerSeries,
  mergeArchive,
} from '../history';
import { Episode, SeriesMeta } from '../models';
import { MovedHistory } from '../move';
import { seasonOptions, seasonsBySeries } from '../months';
import { Profile } from '../profiles';
import { NextState, needsResolve } from '../queue';
import { SettingsService } from '../settings.service';
import { NoticeService } from './notice.service';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type HookName = 'logout' | 'expired' | 'refreshed';

/**
 * Os dados do app: histórico, capas, temporadas, fila "Continuar assistindo", sessão e a busca na
 * Crunchyroll. As telas só leem daqui; quem precisa reagir a "saiu da conta" ou "recarregou" se
 * registra com `on()`.
 */
@Injectable({ providedIn: 'root' })
export class DataStore {
  private readonly cr = inject(CrunchyrollService);
  private readonly coverCache = inject(CoverCacheService);
  private readonly diag = inject(DiagnosticsService);
  private readonly notice = inject(NoticeService);
  readonly settings = inject(SettingsService);

  readonly loggedIn = computed(() => this.settings.session() !== null);
  readonly episodes = signal<Episode[]>([]);
  readonly loaded = signal(false);
  /** O histórico pode ter mais episódios do que o app consegue ver (limite escolhido ou da API). */
  readonly mayHaveMore = signal(false);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  /** Verificação do Cloudflare pendente: mostra o botão para concluí-la. */
  readonly challenge = signal(false);
  readonly loginBusy = signal(false);
  readonly loginError = signal<string | null>(null);

  /** Perfis para escolher (null = a janela está fechada). */
  readonly profileChoices = signal<Profile[] | null>(null);
  /** O perfil em uso, marcado na janela. */
  readonly currentProfile = signal<string | null>(null);
  /** Ainda não se sabe de quem é o histórico: a janela não fecha sem escolha. */
  readonly mustChooseProfile = signal(false);
  readonly profileBusy = signal(false);
  readonly profileError = signal<string | null>(null);

  /** Capas oficiais por série (cache local + busca após carregar o histórico). */
  readonly covers = signal<Record<string, string>>(this.settings.loadCovers());
  /** Temporada e gêneros de cada série (do catálogo), guardados no aparelho. */
  readonly seriesMeta = signal<Record<string, SeriesMeta>>(this.settings.loadMeta());
  /** Fila "Continuar assistindo" da própria Crunchyroll (null = indisponível: usa o histórico). */
  readonly watchlist = signal<ContinueItem[] | null>(this.settings.loadQueue());
  /** Próximo episódio de cada série (plano B quando a lista da Crunchyroll não está disponível). */
  readonly nextStates = signal<Record<string, NextState>>(this.settings.loadNext());

  readonly allSeries = computed(() => {
    const covers = this.covers();
    return groupBySeries(this.episodes()).map((s) => ({
      ...s,
      coverUrl: covers[s.seriesId] ?? s.coverUrl,
    }));
  });
  /**
   * "Continuar assistindo": a lista da Crunchyroll (próximo episódio de cada série, sem as terminadas),
   * ordenada pelo lançamento; se ela não estiver disponível, a fila montada a partir do histórico.
   */
  readonly queueItems = computed<ContinueItem[]>(() => {
    const covers = this.covers();
    const base = this.watchlist() ?? continueWatching(this.episodes(), 30, this.nextStates());
    return base.map((c) => ({ ...c, coverUrl: c.coverUrl ?? covers[c.seriesId] ?? null }));
  });
  /** Desde quando o app enxerga o histórico (data do episódio mais antigo que conhece). */
  readonly coverageFrom = computed(() => coverageStart(this.episodes()));

  lastRefreshAt = 0;
  /** Termina quando as capas, temporadas e gêneros da última busca já foram consultados. */
  catalogReady: Promise<void> = Promise.resolve();
  /** Sobe a cada logout: resposta atrasada de antes dele é descartada (não ressuscita a conta antiga). */
  private authEpoch = 0;
  private resolvingQueue = false;
  private readonly queueFailedAt = new Map<string, number>();
  private readonly hooks: Record<HookName, Array<() => void>> = {
    logout: [],
    expired: [],
    refreshed: [],
  };

  constructor() {
    void this.coverCache.init(); // lê as capas do disco (também num primeiro login)
    // Carrega a última lista guardada mesmo sem sessão (expirou): o novo login não perde o que o
    // app acumulou além da janela da Crunchyroll. Só "Sair da conta" apaga.
    const cached = this.settings.loadHistoryCache();
    if (cached.length > 0) this.episodes.set(cached);
    if (this.loggedIn()) {
      // Mostra na hora a última lista guardada e atualiza por trás.
      if (cached.length > 0) this.loaded.set(true);
      void this.start();
    }
  }

  private async start(): Promise<void> {
    // Quem entrou antes de o app conhecer perfis escolhe uma vez.
    if (this.settings.profile() === null && !(await this.settleProfile())) return;
    await this.refresh();
  }

  /** Registra o que fazer quando a pessoa sai da conta, a sessão expira ou a lista é recarregada. */
  on(name: HookName, fn: () => void): void {
    this.hooks[name].push(fn);
  }

  private fire(name: HookName): void {
    this.hooks[name].forEach((fn) => fn());
  }

  // ---- sessão ----

  async login(): Promise<void> {
    this.loginBusy.set(true);
    this.loginError.set(null);
    try {
      await this.cr.login();
      if (await this.settleProfile()) await this.refresh();
    } catch (e) {
      this.loginError.set(e instanceof Error ? e.message : 'Falha no login.');
    } finally {
      this.loginBusy.set(false);
    }
  }

  async logout(): Promise<void> {
    this.authEpoch++;
    await this.cr.logout();
    this.mustChooseProfile.set(false);
    this.profileChoices.set(null);
    this.forget();
  }

  /** Esquece tudo que é da pessoa (saiu da conta ou trocou de perfil). */
  private forget(): void {
    this.authEpoch++;
    this.settings.clearHistoryCache();
    this.settings.clearNext();
    this.settings.saveQueue(null);
    this.watchlist.set(null);
    this.nextStates.set({});
    this.episodes.set([]);
    this.loaded.set(false);
    this.error.set(null);
    this.loginError.set(null);
    this.challenge.set(false);
    this.fire('logout');
  }

  // ---- perfis ----

  /**
   * Decide o perfil depois de entrar: o já escolhido, o único da conta, ou abre a janela. Devolve se já
   * dá para buscar o histórico.
   */
  private async settleProfile(): Promise<boolean> {
    const epoch = this.authEpoch;
    const chosen = this.settings.profile();
    this.loading.set(true);
    try {
      const list = await this.cr.listProfiles().catch(() => null);
      if (epoch !== this.authEpoch) return false;
      const known = list?.profiles.find((p) => p.id === chosen?.id) ?? (list ? null : chosen);
      if (known) {
        await this.cr.useProfile(known);
      } else if (list?.profiles.length === 1) {
        if (chosen) this.forget();
        this.settings.setProfile(list.profiles[0]);
      } else if (list) {
        this.currentProfile.set(list.current);
        this.mustChooseProfile.set(true);
        this.profileError.set(null);
        this.profileChoices.set(list.profiles);
        return false;
      }
      return true; // sem a lista, segue como antes e tenta de novo na próxima abertura
    } catch (e) {
      if (epoch === this.authEpoch) this.handleError(e);
      return false;
    } finally {
      this.loading.set(false);
    }
  }

  /** "Trocar perfil", no menu. */
  async openProfiles(): Promise<void> {
    if (this.profileBusy()) return;
    const epoch = this.authEpoch;
    this.profileBusy.set(true);
    try {
      const list = await this.cr.listProfiles().catch(() => null);
      if (epoch !== this.authEpoch) return;
      if (!list) return this.notice.show('Não consegui buscar os perfis. Tente de novo.');
      if (list.profiles.length === 1) return this.notice.show('Esta conta só tem um perfil.');
      this.currentProfile.set(this.settings.profile()?.id ?? list.current);
      this.profileError.set(null);
      this.profileChoices.set(list.profiles);
    } finally {
      this.profileBusy.set(false);
    }
  }

  closeProfiles(): void {
    if (!this.mustChooseProfile() && !this.profileBusy()) this.profileChoices.set(null);
  }

  async chooseProfile(profile: Profile): Promise<void> {
    if (this.profileBusy()) return;
    this.profileBusy.set(true);
    this.profileError.set(null);
    try {
      while (this.loading()) await sleep(100); // uma busca do perfil anterior termina antes da troca
      const before = this.settings.profile()?.id ?? this.currentProfile();
      await this.cr.useProfile(profile);
      // O histórico guardado é do perfil anterior: nada dele pode aparecer (nem ser apagado) neste.
      if (profile.id !== before) this.forget();
      this.mustChooseProfile.set(false);
      this.profileChoices.set(null);
      void this.refresh();
    } catch (e) {
      if (e instanceof SessionExpiredError || (e instanceof ApiError && e.status === 401)) {
        this.mustChooseProfile.set(false);
        this.profileChoices.set(null);
        this.settings.setSession(null);
        this.handleError(new SessionExpiredError('Sessão expirada'));
      } else {
        this.profileError.set(
          e instanceof ApiError && e.code !== 'PROFILE'
            ? e.message
            : 'A Crunchyroll não abriu esse perfil. Se ele tiver PIN, tire o PIN no site e tente de novo.',
        );
      }
    } finally {
      this.profileBusy.set(false);
    }
  }

  /** Abre o site para concluir a verificação do Cloudflare e tenta de novo. */
  async resolveChallenge(): Promise<void> {
    await this.cr.openVerification();
    this.challenge.set(false);
    this.error.set(null);
    await this.refresh();
  }

  handleError(e: unknown): void {
    if (e instanceof SessionExpiredError) {
      // O histórico guardado fica (só aparece depois de entrar de novo).
      this.loaded.set(false);
      this.loginError.set('Sua sessão expirou. Entre novamente.');
      this.fire('expired');
    } else if (e instanceof ApiError) {
      this.error.set(e.message);
      this.challenge.set(e.code === 'CHALLENGE');
    } else {
      this.error.set('Erro inesperado. Veja o Diagnóstico.');
    }
  }

  // ---- dados ----

  /**
   * Busca o histórico e junta ao guardado. Devolve se a Crunchyroll pode ter mais do que entregou
   * (null = a busca falhou). `max` só vale para esta busca; o padrão é a opção "Carregar até".
   * `onProgress` recebe quantos episódios já foram lidos.
   */
  async refresh(
    max = this.settings.maxEpisodes(),
    onProgress?: (episodes: number) => void,
  ): Promise<boolean | null> {
    if (this.profileChoices() !== null) return null; // ainda escolhendo de quem é o histórico
    const epoch = this.authEpoch;
    this.loading.set(true);
    this.error.set(null);
    try {
      const scan = await this.cr.scanHistory(max, onProgress);
      if (epoch !== this.authEpoch) return null; // saiu da conta durante a carga
      // O que saiu da janela da API continua guardado no aparelho (histórico acumulado).
      if (scan.episodes.length === 0 && this.episodes().length > 0) {
        this.notice.show('A Crunchyroll devolveu o histórico vazio: mantive o último guardado.');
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
      this.fire('refreshed');
      this.catalogReady = this.loadCovers();
      void this.loadWatchlist();
      void this.resolveQueue();
      return scan.capped;
    } catch (e) {
      if (epoch === this.authEpoch) this.handleError(e);
      return null;
    } finally {
      this.loading.set(false);
    }
  }

  /**
   * Junta o histórico acumulado pelo app antigo (ver `MoveState`). Recusa se for de outra conta.
   * Sem sessão ele só fica guardado, e aparece depois que a pessoa entrar.
   */
  adopt(old: MovedHistory): boolean {
    const owner = this.settings.session()?.accountId ?? this.settings.historyOwner();
    if (owner && owner !== old.owner) return false;
    const here = this.episodes();
    this.settings.setHistoryOwner(old.owner);
    this.episodes.set(mergeArchive(here, old.episodes, true, ARCHIVE_MAX));
    this.settings.saveHistoryCache(this.episodes());
    return true;
  }

  /** Tira da fila (e dos widgets) o que acabou de sair do histórico. */
  dropFromQueue(goneEpisodeIds: ReadonlySet<string>, seriesIds: readonly string[]): void {
    const queue = this.watchlist();
    if (!queue) return;
    const left = queue.filter(
      (c) => !goneEpisodeIds.has(c.episodeId) && !seriesIds.includes(c.seriesId),
    );
    if (left.length !== queue.length) {
      this.watchlist.set(left);
      this.settings.saveQueue(left);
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
            if (epoch !== this.authEpoch) return;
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
    const seasons = seasonOptions(
      [...seasonsBySeries(eps, meta).values()].map((s) => ({ seasons: s })),
    )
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

  // ---- capas ----

  /** Imagem do cartão do "Continuar assistindo": miniatura do episódio ou capa da série. */
  continueSrc(c: { seriesId: string; coverUrl: string | null }): string | null {
    return this.coverCache.ready() ? (this.coverSrc(c) ?? c.coverUrl) : null;
  }

  /** Endereço da capa: o arquivo salvo no aparelho, ou o remoto se ainda não foi baixado. */
  coverSrc(s: { seriesId: string; coverUrl: string | null }): string | null {
    if (!this.coverCache.ready()) return null;
    return this.coverCache.local()[keyOf(s.seriesId)] ?? s.coverUrl;
  }
}
