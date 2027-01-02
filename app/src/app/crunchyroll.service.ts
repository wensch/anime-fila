import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { Injectable, inject } from '@angular/core';
import { DiagnosticsService } from './diagnostics.service';
import {
  AUTH_PATH,
  BIG_PAGE_SIZE,
  DELETE_CONCURRENCY,
  fill,
  isCrunchyrollUrl,
  MAX_CATALOG_IDS,
  MAX_RETRIES,
  PAGE_SIZE,
} from './endpoints';
import {
  ContinueItem,
  extractSeriesCovers,
  extractSeriesMeta,
  normalizeHistoryItem,
} from './history';
import { normalizeWatchlist } from './watchlist';
import { NextEpisode, findNext, normalizeCatalogEpisodes, normalizeSeasons } from './queue';
import { mustSwitch, normalizeProfiles, Profile, switchForm } from './profiles';
import { PageFetch } from './page-fetch';
import { DeleteOutcome, Episode, SeriesMeta } from './models';
import { Session, SettingsService } from './settings.service';
import { shapeOf } from './shape';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** 'CHALLENGE' = verificação do Cloudflare pendente. */
    readonly code?: string,
  ) {
    super(message);
  }
}

/** A sessão expirou e não deu para renová-la: o usuário precisa entrar de novo. */
export class SessionExpiredError extends Error {}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Resume um corpo de erro para o log sem vazar dados: só campos conhecidos, truncados. */
function summarizeError(data: unknown): string {
  if (!data) return '';
  if (typeof data === 'string') return data.replace(/\s+/g, ' ').slice(0, 160);
  const d = data as Record<string, unknown>;
  const parts = [d['error'], d['error_description'], d['code'], d['message']].filter(
    (x) => typeof x === 'string',
  );
  return (parts.join(' | ') || JSON.stringify(Object.keys(d))).slice(0, 200);
}

/**
 * Cliente da Crunchyroll. No APK, todas as chamadas saem de dentro de um WebView real com o
 * site aberto (plugin PageFetch), único jeito de passar pelo Cloudflare. No navegador de
 * desenvolvimento cai para fetch e será barrado por CORS.
 */
@Injectable({ providedIn: 'root' })
export class CrunchyrollService {
  private readonly settings = inject(SettingsService);
  private readonly diag = inject(DiagnosticsService);

  private refreshing: Promise<Session> | null = null;
  /** Sobe a cada logout: uma renovação de token que chega depois dele é descartada. */
  private authEpoch = 0;
  /** A API aceita páginas maiores que 100? undefined = ainda não sabemos. */
  private bigPages: boolean | undefined;
  private readonly native = Capacitor.isNativePlatform();

  get loggedIn(): boolean {
    return this.settings.session() !== null;
  }

  /**
   * Login no site real, dentro de um WebView em tela cheia. O usuário digita e-mail e senha
   * na página da Crunchyroll (o app nunca os vê). Terminado o login, a sessão vem do cookie.
   */
  async login(): Promise<void> {
    if (!this.native) throw new ApiError(0, 'O login só funciona no aplicativo instalado (APK).');
    const base = this.settings.config().baseUrl;
    await PageFetch.show({ url: `${base}/login` });
    return new Promise<void>((resolve, reject) => {
      let trying = false;
      let finished = false;
      const handles: { remove(): Promise<void> }[] = [];
      const done = (err?: Error) => {
        finished = true;
        handles.forEach((h) => void h.remove());
        err ? reject(err) : resolve();
      };
      void PageFetch.addListener('pageFinished', async ({ url }) => {
        if (trying || finished || /\/(login|register|forgot|password)/.test(new URL(url).pathname))
          return;
        trying = true;
        try {
          // O perfil é escolhido depois: o guardado pode ser de outra conta.
          await this.requestToken(null);
          await PageFetch.hide();
          done();
        } catch {
          /* ainda sem sessão: o usuário continua no login */
        } finally {
          trying = false;
        }
      }).then((h) => handles.push(h));
      void PageFetch.addListener('closed', () => {
        if (!finished) done(new Error('Login cancelado.'));
      }).then((h) => handles.push(h));
    });
  }

  /** Sai da conta de verdade: apaga a sessão do app e os cookies do site no WebView. */
  async logout(): Promise<void> {
    this.authEpoch++;
    this.settings.setSession(null);
    this.settings.setProfile(null);
    if (this.native) {
      try {
        await PageFetch.clearSession();
      } catch (e) {
        this.diag.log(`sair: não foi possível limpar o WebView (${(e as Error).message})`);
      }
    }
  }

  /** Os perfis da conta e em qual o site abre. null = a Crunchyroll não entregou a lista. */
  async listProfiles(): Promise<{ profiles: Profile[]; current: string | null } | null> {
    const token = await this.cookieToken(); // sem trocar de perfil: vale mesmo se o escolhido sumiu
    const res = await this.http('GET', this.settings.config().profilesPath, {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    const list = res.ok ? normalizeProfiles(res.data) : null;
    if (!list) {
      if (res.ok) this.diag.log(`perfis: formato inesperado: ${shapeOf(res.data).slice(0, 300)}`);
      return null;
    }
    this.diag.log(`perfis: ${list.profiles.length} na conta`);
    return { profiles: list.profiles, current: token.profile_id ?? list.selected };
  }

  /** Passa a usar o perfil. Se a Crunchyroll recusar, tudo fica como estava. */
  async useProfile(profile: Profile): Promise<void> {
    await this.refreshing?.catch(() => undefined); // uma renovação antiga não pode valer depois da troca
    await this.requestToken(profile.id);
    this.settings.setProfile(profile);
  }

  /** Mostra o site em tela cheia para concluir uma verificação do Cloudflare; resolve ao fechar. */
  async openVerification(): Promise<void> {
    if (!this.native) return;
    await PageFetch.show({ url: `${this.settings.config().baseUrl}/` });
    await new Promise<void>((resolve) => {
      const handles: { remove(): Promise<void> }[] = [];
      void PageFetch.addListener('closed', () => {
        handles.forEach((h) => void h.remove());
        resolve();
      }).then((h) => handles.push(h));
    });
  }

  /** Carrega até `max` episódios (mais recentes primeiro), pedindo páginas de 100. */
  async listHistory(max: number): Promise<Episode[]> {
    return (await this.scanHistory(max)).episodes;
  }

  /**
   * Como listHistory, mas diz se o histórico pode ter mais do que o devolvido (`capped`):
   * quando o limite foi atingido ou a API recusou uma página além da janela que ela entrega.
   */
  async scanHistory(
    max: number,
    onProgress?: (episodes: number) => void,
  ): Promise<{ episodes: Episode[]; capped: boolean }> {
    const accountId = await this.accountId();
    const path = fill(this.settings.config().historyPath, { account: accountId });
    const byId = new Map<string, Episode>();
    const maxPages = Math.ceil(max / PAGE_SIZE) + 2; // folga para páginas com repetidos
    // Tenta páginas grandes (menos chamadas e, quem sabe, janela maior); se a API recusar ou
    // limitar a 100, volta às páginas de 100 e lembra disso.
    let pageSize = max > PAGE_SIZE && this.bigPages !== false ? BIG_PAGE_SIZE : PAGE_SIZE;
    let capped = false;
    let rawTotal = 0;
    let firstRaw: unknown = null;
    for (let page = 1; page <= maxPages; page++) {
      let body: any;
      try {
        body = await this.authed('GET', path, {
          params: {
            page: String(page),
            page_size: String(pageSize),
            locale: this.settings.config().locale,
          },
        });
      } catch (e) {
        if (e instanceof ApiError && e.status === 400) {
          if (page === 1 && pageSize !== PAGE_SIZE) {
            this.bigPages = false;
            this.diag.log(`histórico: página de ${pageSize} recusada; voltando para ${PAGE_SIZE}`);
            pageSize = PAGE_SIZE;
            page--; // repete a primeira página
            continue;
          }
          // A API só entrega uma janela fixa dos mais recentes: página além dela = 400.
          if (page > 1) {
            this.diag.log(
              `histórico: a API recusou a página ${page}; usando as ${byId.size} já lidas`,
            );
            capped = true;
            break;
          }
        }
        throw e;
      }
      const data: any[] = body?.data ?? [];
      if (page === 1 && pageSize !== PAGE_SIZE) {
        // Se veio mais de 100, a API respeita páginas grandes; senão ela limitou a 100.
        this.bigPages = data.length > PAGE_SIZE;
        if (!this.bigPages) pageSize = PAGE_SIZE;
      }
      const before = byId.size;
      let recognized = 0;
      for (const raw of data) {
        const ep = normalizeHistoryItem(raw);
        if (ep) {
          byId.set(ep.episodeId, ep);
          recognized++;
        }
      }
      onProgress?.(byId.size);
      rawTotal += data.length;
      firstRaw ??= data[0] ?? null;
      this.diag.log(
        `histórico p.${page} (tam. ${pageSize}): ${data.length} itens (${recognized} reconhecidos), ${byId.size - before} novos, total=${body?.total ?? '?'}`,
      );
      if (data.length === 0 || data.length < pageSize) break;
      if (byId.size === before) break; // a API ignorou o número da página: evita laço
      if (byId.size >= max) {
        capped = true;
        break;
      }
    }
    // Itens vieram, mas nenhum foi reconhecido: a Crunchyroll mudou o formato. Isso NÃO é "histórico
    // vazio": avisa em vez de apagar o que o app guardou (e a conferência de remoção não mente).
    if (rawTotal > 0 && byId.size === 0) {
      this.diag.log(`histórico: formato inesperado do 1º item: ${shapeOf(firstRaw).slice(0, 400)}`);
      throw new ApiError(
        502,
        'A Crunchyroll devolveu o histórico num formato que o app não reconhece. Veja o Diagnóstico.',
      );
    }
    return { episodes: [...byId.values()].slice(0, max), capped };
  }

  /**
   * IDs de todos os episódios de uma série pelo catálogo (temporadas -> episódios, com as versões
   * dubladas). Serve para apagar o que o histórico não lista por estar além da janela da API.
   * Falhas não interrompem: devolve o que conseguiu.
   */
  async getCatalogEpisodeIds(seriesId: string): Promise<string[]> {
    const cfg = this.settings.config();
    const ids = new Set<string>();
    try {
      const seasons: any = await this.authed('GET', fill(cfg.seasonsPath, { id: seriesId }), {
        params: { locale: cfg.locale },
      });
      for (const season of seasons?.data ?? []) {
        if (!season?.id || ids.size >= MAX_CATALOG_IDS) continue;
        const eps: any = await this.authed('GET', fill(cfg.episodesPath, { id: season.id }), {
          params: { locale: cfg.locale },
        });
        for (const ep of eps?.data ?? []) {
          if (ep?.id) ids.add(ep.id);
          for (const v of ep?.versions ?? []) if (v?.guid) ids.add(v.guid);
        }
      }
    } catch (e) {
      if (e instanceof SessionExpiredError) throw e;
      this.diag.log(`catálogo da série: falhou (${(e as Error).message})`);
    }
    this.diag.log(`catálogo: ${ids.size} episódios (incl. versões) para a série`);
    return [...ids].slice(0, MAX_CATALOG_IDS);
  }

  /**
   * Lista "Continuar assistindo" da própria Crunchyroll (o próximo episódio de cada série que você
   * está vendo). null = indisponível ou em formato inesperado: o app usa o histórico no lugar.
   */
  async getWatchlist(): Promise<ContinueItem[] | null> {
    const cfg = this.settings.config();
    try {
      const accountId = await this.accountId();
      const body: any = await this.authed('GET', fill(cfg.watchlistPath, { account: accountId }), {
        params: { n: '100', order: 'desc', locale: cfg.locale },
      });
      const items = normalizeWatchlist(body);
      if (items === null) {
        this.diag.log(
          `fila: resposta da Crunchyroll em formato inesperado: ${shapeOf(body).slice(0, 300)}`,
        );
      } else {
        const total = body.data.length;
        this.diag.log(
          `fila: lista da Crunchyroll: ${items.length} para continuar (de ${total} na lista)`,
        );
        if (items.length === 0 && total > 0) {
          this.diag.log(`fila: formato do 1º item: ${shapeOf(body.data[0]).slice(0, 400)}`);
        }
      }
      return items;
    } catch (e) {
      if (e instanceof SessionExpiredError) throw e;
      this.diag.log(
        `fila: lista da Crunchyroll indisponível (${(e as Error).message}); usando o histórico`,
      );
      return null;
    }
  }

  /**
   * Próximo episódio já lançado depois do que o usuário viu por último, pelo catálogo da série.
   * null = não há (série terminada ou em dia); undefined = não deu para saber. Falhas de rede/API
   * são lançadas: quem chama decide (a série segue na fila e tenta de novo mais tarde).
   */
  async resolveNext(e: Episode, now = Date.now()): Promise<NextEpisode | null | undefined> {
    const cfg = this.settings.config();
    const params = { locale: cfg.locale };
    const seasons = normalizeSeasons(
      await this.authed('GET', fill(cfg.seasonsPath, { id: e.seriesId }), { params }),
    );
    const next = await findNext(
      {
        seasonId: e.seasonId ?? null,
        seasonNumber: e.seasonNumber ?? null,
        sequence: e.sequence ?? null,
        number: e.episodeNumber,
      },
      seasons,
      async (seasonId) =>
        normalizeCatalogEpisodes(
          await this.authed('GET', fill(cfg.episodesPath, { id: seasonId }), { params }),
        ),
      now,
    );
    this.diag.log(
      `fila: "${e.seriesTitle}" ep ${e.episodeNumber ?? '?'} -> ${
        next === undefined
          ? 'indefinido'
          : next === null
            ? 'sem próximo'
            : 'próximo ep ' + (next.number ?? '?')
      }`,
    );
    return next;
  }

  /**
   * Sonda SOMENTE LEITURA: pede a vários endpoints candidatos e registra no Diagnóstico a forma
   * das respostas (campos e tipos, nunca valores). Serve para descobrir como é a "Fila" da
   * Crunchyroll, qual o limite real do histórico e quais metadados existem (gêneros etc.).
   */
  async probeApi(sample: { episodeIds: string[]; seriesId: string | null }): Promise<void> {
    const acc = await this.accountId();
    const locale = this.settings.config().locale;
    const run = async (label: string, path: string, params: Record<string, string> = {}) => {
      try {
        const body = await this.authed('GET', path, { params: { locale, ...params } });
        this.diag.log(`SONDA ${label}: ${shapeOf(body).slice(0, 700)}`);
        return body as any;
      } catch (e) {
        if (e instanceof SessionExpiredError) throw e;
        this.diag.log(`SONDA ${label}: ${(e as Error).message}`);
        return null;
      }
    };
    await run('fila (watchlist)', `/content/v2/discover/${acc}/watchlist`, { n: '3' });
    await run('fila (antigo)', `/content/v2/${acc}/watchlist`, { n: '3' });
    await run('histórico pág. 1 x1000', `/content/v2/${acc}/watch-history`, {
      page: '1',
      page_size: '1000',
    });
    await run('histórico pág. 2 x500', `/content/v2/${acc}/watch-history`, {
      page: '2',
      page_size: '500',
    });
    if (sample.episodeIds.length > 0) {
      await run('progresso (playheads)', `/content/v2/${acc}/playheads`, {
        content_ids: sample.episodeIds.slice(0, 3).join(','),
      });
    }
    if (sample.seriesId) {
      await run(
        'metadados da série',
        fill(this.settings.config().objectsPath, { ids: sample.seriesId }),
      );
      const seasons = await run(
        'temporadas',
        fill(this.settings.config().seasonsPath, { id: sample.seriesId }),
      );
      const first = seasons?.data?.[0]?.id;
      if (first)
        await run(
          'episódios da temporada',
          fill(this.settings.config().episodesPath, { id: first }),
        );
    }
    this.diag.log('SONDA concluída');
  }

  /** Capas oficiais das séries (em lotes de 20). Falhas não interrompem: devolve o que conseguir. */
  async getSeriesCovers(seriesIds: string[]): Promise<Record<string, string>> {
    return (await this.getSeriesInfo(seriesIds)).covers;
  }

  /** Capa, temporada e gêneros de cada série, na mesma consulta ao catálogo (lotes de 20). */
  async getSeriesInfo(
    seriesIds: string[],
  ): Promise<{ covers: Record<string, string>; meta: Record<string, SeriesMeta> }> {
    const covers: Record<string, string> = {};
    const meta: Record<string, SeriesMeta> = {};
    const tpl = this.settings.config().objectsPath;
    const locale = this.settings.config().locale;
    for (let i = 0; i < seriesIds.length; i += 20) {
      const ids = seriesIds
        .slice(i, i + 20)
        .map(encodeURIComponent)
        .join(',');
      try {
        const body = await this.authed('GET', tpl.replace('{ids}', ids), { params: { locale } });
        Object.assign(covers, extractSeriesCovers(body));
        Object.assign(meta, extractSeriesMeta(body));
      } catch (e) {
        if (e instanceof SessionExpiredError) throw e;
        this.diag.log(`capas: lote ${i / 20 + 1} falhou (${(e as Error).message})`);
      }
    }
    const withSeason = Object.values(meta).filter((m) => m.season !== null).length;
    this.diag.log(
      `capas: ${Object.keys(covers).length} de ${seriesIds.length} séries; temporada em ${withSeason}`,
    );
    return { covers, meta };
  }

  /**
   * Apaga em lotes paralelos; falhas individuais não interrompem o resto.
   * `onProgress` recebe (feitos, total) a cada lote; `isCancelled` é checado entre lotes.
   */
  async deleteEpisodes(
    ids: string[],
    opts: { onProgress?: (done: number, total: number) => void; isCancelled?: () => boolean } = {},
  ): Promise<DeleteOutcome> {
    const accountId = await this.accountId();
    const tpl = this.settings.config().deletePath;
    const out: DeleteOutcome = { deleted: [], missing: [], failed: [], cancelled: false };
    opts.onProgress?.(0, ids.length);
    for (let i = 0; i < ids.length; i += DELETE_CONCURRENCY) {
      if (opts.isCancelled?.()) {
        out.cancelled = true;
        break;
      }
      const chunk = ids.slice(i, i + DELETE_CONCURRENCY);
      const results = await Promise.allSettled(
        chunk.map((id) => this.authed('DELETE', fill(tpl, { account: accountId, id }))),
      );
      let expired = false;
      results.forEach((r, idx) => {
        if (r.status === 'fulfilled') out.deleted.push(chunk[idx]);
        else if (r.reason instanceof SessionExpiredError) expired = true;
        else if (r.reason instanceof ApiError && r.reason.status === 404)
          out.missing!.push(chunk[idx]);
        else out.failed.push({ id: chunk[idx], error: (r.reason as Error).message });
      });
      opts.onProgress?.(out.deleted.length + out.missing!.length + out.failed.length, ids.length);
      if (expired) {
        // Não lança: o chamador precisa saber o que já foi apagado para atualizar a tela.
        out.expired = true;
        break;
      }
    }
    return out;
  }

  // ---- internos ----

  private async accountId(): Promise<string> {
    const cached = this.settings.session()?.accountId;
    if (cached) return cached;
    const me: any = await this.authed('GET', this.settings.config().mePath);
    const id = me?.account_id;
    if (!id) throw new ApiError(502, 'Resposta de /me sem account_id');
    const s = this.settings.session();
    if (s) this.settings.setSession({ ...s, accountId: id });
    return id;
  }

  private async http(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    opts: { headers?: Record<string, string>; params?: Record<string, string>; data?: string } = {},
  ) {
    this.diag.hide(this.settings.session()?.accountId);
    const { baseUrl } = this.settings.config();
    // O token vai junto: nunca para fora da Crunchyroll, nem se a configuração for editada.
    if (!isCrunchyrollUrl(baseUrl))
      throw new ApiError(0, 'Endereço da API inválido (só https://…crunchyroll.com).');
    const url = new URL(baseUrl + path);
    for (const [k, v] of Object.entries(opts.params ?? {})) url.searchParams.set(k, v);
    let status: number;
    let data: any;
    try {
      if (this.native) {
        // Vai de dentro do WebView com a página da Crunchyroll aberta (passa pelo Cloudflare).
        await PageFetch.ensureLoaded({ url: baseUrl + '/' });
        const r = await PageFetch.fetch({
          url: url.toString(),
          method,
          headers: { Accept: 'application/json', ...opts.headers },
          body: opts.data,
        });
        if (r.error) throw new Error(r.error);
        status = r.status ?? 0;
        try {
          data = r.body ? JSON.parse(r.body) : null;
        } catch {
          data = r.body ?? null;
        }
      } else {
        const r = await CapacitorHttp.request({
          url: url.toString(),
          method,
          headers: { Accept: 'application/json', ...opts.headers },
          data: opts.data,
          connectTimeout: 15000,
          readTimeout: 30000,
        });
        status = r.status;
        data = r.data;
      }
    } catch (e) {
      const code = (e as { code?: string }).code;
      this.diag.log(`${method} ${path} -> FALHA: ${code ?? ''} ${(e as Error).message}`);
      if (code === 'CHALLENGE') {
        throw new ApiError(403, 'A Crunchyroll pediu uma verificação de segurança.', 'CHALLENGE');
      }
      throw new ApiError(0, 'Sem conexão com a Crunchyroll. Verifique sua internet.');
    }
    const ok = status >= 200 && status < 300;
    this.diag.log(`${method} ${path} -> ${status}${ok ? '' : ' ' + summarizeError(data)}`);
    return { ok, status, data };
  }

  /** Troca o cookie de sessão do site (etp_rt_cookie) por um access_token, no perfil em que o site abre. */
  private async cookieToken(): Promise<any> {
    const form = new URLSearchParams({
      grant_type: 'etp_rt_cookie',
      scope: 'offline_access',
      device_id: this.settings.deviceId,
      device_type: 'Chrome on Android',
    });
    const res = await this.http('POST', AUTH_PATH, {
      headers: {
        Authorization: `Basic ${this.settings.config().basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      data: form.toString(),
    });
    if (!res.ok) {
      throw new ApiError(res.status, `Sessão não autorizada (${res.status}). Veja o Diagnóstico.`);
    }
    const d = res.data ?? {};
    if (!d.access_token) throw new ApiError(502, 'Resposta de login sem access_token.');
    return d;
  }

  /**
   * Abre a sessão no perfil pedido. Se não der, falha: seguir no perfil de outra pessoa mostraria (e
   * poderia apagar) o histórico dela.
   */
  private async requestToken(profileId = this.settings.profile()?.id ?? null): Promise<Session> {
    const epoch = this.authEpoch;
    let d = await this.cookieToken();
    if (mustSwitch(d, profileId)) {
      if (!d.refresh_token) this.diag.log(`perfil: resposta sem refresh_token: ${shapeOf(d)}`);
      const res = await this.http('POST', AUTH_PATH, {
        headers: {
          Authorization: `Basic ${this.settings.config().basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        data: switchForm(d.refresh_token ?? '', profileId, this.settings.deviceId),
      });
      const opened = res.data?.profile_id;
      if (!res.ok || !res.data?.access_token || (opened && opened !== profileId)) {
        // Não é sessão expirada: o login continua valendo.
        throw new ApiError(
          res.status >= 500 || res.status === 429 ? res.status : 409,
          'A Crunchyroll não abriu o perfil escolhido. Escolha de novo no menu, em Trocar perfil.',
          'PROFILE',
        );
      }
      d = { ...res.data, account_id: res.data.account_id ?? d.account_id };
    }
    const session: Session = {
      accessToken: d.access_token,
      expiresAt: Date.now() + (Number(d.expires_in) || 300) * 1000,
      accountId: d.account_id ?? this.settings.session()?.accountId ?? null,
    };
    // Saiu da conta enquanto o token era renovado: não devolve a sessão que a pessoa acabou de encerrar.
    if (epoch !== this.authEpoch) throw new SessionExpiredError('Sessão encerrada');
    this.settings.setSession(session);
    return session;
  }

  /** Renova o token pelo cookie; chamadas simultâneas compartilham a mesma renovação. */
  private refresh(): Promise<Session> {
    this.refreshing ??= (async () => {
      try {
        return await this.requestToken();
      } catch (e) {
        // Só 400/401 significam sessão inválida; 429/408 e semelhantes são passageiros.
        if (e instanceof ApiError && (e.status === 400 || e.status === 401)) {
          this.settings.setSession(null);
          throw new SessionExpiredError('Sessão expirada');
        }
        throw e;
      }
    })().finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  private async validToken(): Promise<string> {
    let s = this.settings.session();
    if (!s) throw new SessionExpiredError('Não autenticado');
    if (s.expiresAt - Date.now() < 60_000) s = await this.refresh();
    return s.accessToken;
  }

  /** Chamada autenticada: renova o token no 401 e tenta de novo (com espera) em 429/5xx. */
  private async authed(
    method: 'GET' | 'DELETE',
    path: string,
    opts: { params?: Record<string, string> } = {},
  ): Promise<unknown> {
    let refreshed = false;
    let retries = 0;
    for (;;) {
      const token = await this.validToken();
      const res = await this.http(method, path, {
        headers: { Authorization: `Bearer ${token}` },
        params: opts.params,
      });
      if (res.ok) return res.data;
      if (res.status === 401) {
        if (refreshed) {
          this.settings.setSession(null);
          throw new SessionExpiredError('Sessão expirada');
        }
        refreshed = true;
        await this.refresh();
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && retries < MAX_RETRIES) {
        const wait = 1000 * 2 ** retries; // 1s, 2s, 4s
        retries++;
        this.diag.log(
          `${method} ${path}: ${res.status}, nova tentativa ${retries}/${MAX_RETRIES} em ${wait / 1000}s`,
        );
        await sleep(wait);
        continue;
      }
      throw new ApiError(
        res.status,
        `Crunchyroll respondeu ${res.status} em ${method} ${this.diag.mask(path)}`,
      );
    }
  }
}
