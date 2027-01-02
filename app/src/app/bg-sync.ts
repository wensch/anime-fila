/**
 * Atualização em segundo plano da fila "Continuar assistindo" (widgets da tela inicial).
 *
 * Este arquivo é empacotado (esbuild) em `bg-sync.js` e executado dentro de um WebView escondido
 * com o site da Crunchyroll aberto, sem o app aberto: faz o login pelo cookie da sessão, lê o
 * histórico, descobre o próximo episódio de cada série (mesma lógica do app) e devolve a lista
 * pronta para os widgets. Nada aqui depende do Angular.
 */
import {
  ApiConfig,
  AUTH_PATH,
  DEFAULT_CONFIG,
  MAX_RETRIES,
  NEXT_TTL_EMPTY_MS,
  NEXT_TTL_MS,
  QUEUE_CANDIDATES,
  QUEUE_CONCURRENCY,
  fill,
  isCrunchyrollUrl,
} from './endpoints';
import { continueWatching, isWatched, latestPerSeries, normalizeHistoryItem } from './history';
import { Episode } from './models';
import {
  NextState,
  findNext,
  needsResolve,
  normalizeCatalogEpisodes,
  normalizeSeasons,
} from './queue';
import { mustSwitch, switchForm } from './profiles';
import { radarData } from './radar';
import { WidgetPushItem, toWidgetPayload } from './widget';
import { normalizeWatchlist } from './watchlist';

/**
 * Configuração enviada pelo app. Os endereços da API são opcionais: o que faltar vem de
 * DEFAULT_CONFIG (endpoints.ts, o único lugar com os padrões da API).
 */
export interface BgConfig extends Partial<ApiConfig> {
  accountId: string | null;
  deviceId: string;
  /** Perfil escolhido no app (ausente = o que o site abrir). */
  profileId?: string | null;
  /** Resultado da busca do próximo episódio de cada série, da execução anterior. */
  next: Record<string, NextState>;
  /** Ligado ao Radar de Animes: além da fila, devolve o que foi visto. */
  radar?: boolean;
  /** Tempo (ms) depois do qual não começa novas buscas no catálogo. */
  budgetMs?: number;
}

export interface BgResult {
  items: WidgetPushItem[];
  next: Record<string, NextState>;
  accountId: string;
  /** De onde veio a lista: a da própria Crunchyroll ou montada a partir do histórico. */
  source: 'watchlist' | 'history';
  /** O que mandar ao Radar de Animes (ver radar.ts), se estiver ligado e houver algo. */
  radar?: string;
}

/** SESSION = a sessão da Crunchyroll caiu (é preciso entrar de novo no app). */
export class BgError extends Error {
  constructor(
    readonly code: 'SESSION' | 'HTTP',
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

export interface BgDeps {
  fetch: typeof fetch;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

/** Episódios do histórico lidos por execução (2 páginas de 100). */
const HISTORY_PAGES = 2;
/** Séries com busca de próximo episódio por execução: o resto fica para a próxima. */
const MAX_RESOLVE_PER_RUN = 12;
/** Depois disso não começa novas buscas (o WebView tem um tempo limite). */
const BUDGET_MS = 45_000;

export async function run(input: BgConfig, deps?: Partial<BgDeps>): Promise<BgResult> {
  // Campos ausentes ou nulos (por exemplo, o Android ainda sem a configuração do app) usam o padrão.
  const defined = Object.fromEntries(Object.entries(input).filter(([, v]) => v != null));
  const cfg = { ...DEFAULT_CONFIG, ...defined } as ApiConfig & BgConfig;
  if (!isCrunchyrollUrl(cfg.baseUrl)) cfg.baseUrl = DEFAULT_CONFIG.baseUrl;
  const d: BgDeps = {
    fetch: deps?.fetch ?? ((input, init) => fetch(input, init)),
    now: deps?.now ?? (() => Date.now()),
    sleep: deps?.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
  };
  const started = d.now();

  // 1) Troca o cookie da sessão por um token (como o app faz).
  const form = new URLSearchParams({
    grant_type: 'etp_rt_cookie',
    scope: 'offline_access',
    device_id: cfg.deviceId,
    device_type: 'Chrome on Android',
  });
  const askToken = (body: string) =>
    d.fetch(cfg.baseUrl + AUTH_PATH, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${cfg.basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body,
      credentials: 'include',
    });
  const tokenRes = await askToken(form.toString());
  if (tokenRes.status === 400 || tokenRes.status === 401) {
    throw new BgError('SESSION', `token ${tokenRes.status}`);
  }
  if (!tokenRes.ok) throw new BgError('HTTP', `token ${tokenRes.status}`);
  let tok: any = await tokenRes.json();
  const profileId = cfg.profileId ?? null;
  if (tok?.access_token && mustSwitch(tok, profileId)) {
    const res = await askToken(switchForm(tok.refresh_token ?? '', profileId, cfg.deviceId));
    const own: any = res.ok ? await res.json() : null;
    // Nunca segue no perfil de outra pessoa: os widgets ficam com a última lista.
    if (!own?.access_token || (own.profile_id && own.profile_id !== profileId))
      throw new BgError('HTTP', `perfil ${res.status}`);
    tok = { ...own, account_id: own.account_id ?? tok.account_id };
  }
  if (!tok?.access_token) throw new BgError('HTTP', 'resposta sem access_token');
  const accountId: string | null = tok.account_id ?? cfg.accountId;
  if (!accountId) throw new BgError('HTTP', 'sem account_id');

  const get = async (path: string, params: Record<string, string>): Promise<any> => {
    const url = new URL(cfg.baseUrl + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    for (let attempt = 0; ; attempt++) {
      const res = await d.fetch(url.toString(), {
        headers: { Authorization: `Bearer ${tok.access_token}`, Accept: 'application/json' },
        credentials: 'include',
      });
      if (res.ok) return res.json();
      if (res.status === 401) throw new BgError('SESSION', 'API 401');
      if ((res.status === 429 || res.status >= 500) && attempt < MAX_RETRIES) {
        await d.sleep(1000 * 2 ** attempt);
        continue;
      }
      // Só o tipo da chamada: o caminho completo traz o código da conta, e esta mensagem pode aparecer no widget.
      throw new BgError('HTTP', `${res.status} em ${path.split('/').pop()}`);
    }
  };

  const historyPath = fill(cfg.historyPath, { account: accountId });
  const readHistory = async (locale: string): Promise<Episode[]> => {
    const byId = new Map<string, Episode>();
    for (let page = 1; page <= HISTORY_PAGES; page++) {
      const body = await get(historyPath, {
        page: String(page),
        page_size: '100',
        locale,
      });
      const data: any[] = body?.data ?? [];
      for (const raw of data) {
        const ep = normalizeHistoryItem(raw);
        if (ep) byId.set(ep.episodeId, ep);
      }
      if (data.length < 100) break;
    }
    return [...byId.values()];
  };

  // 2) A lista "Continuar assistindo" da própria Crunchyroll, quando ela responde no formato esperado.
  {
    try {
      const body = await get(fill(cfg.watchlistPath, { account: accountId }), {
        n: '100',
        order: 'desc',
        locale: cfg.locale,
      });
      const queue = normalizeWatchlist(body);
      if (queue !== null) {
        // O histórico só interessa ao Radar: se falhar, os widgets seguem funcionando. Em inglês
        // porque o MyAnimeList não conhece os títulos em português.
        const seen = cfg.radar ? await readHistory('en-US').catch(() => []) : [];
        return {
          radar: radarData(seen) ?? undefined,
          items: toWidgetPayload(queue),
          next: cfg.next ?? {},
          accountId,
          source: 'watchlist',
        };
      }
    } catch (err) {
      if (err instanceof BgError && err.code === 'SESSION') throw err;
      // indisponível: segue com o histórico
    }
  }

  // 3) Plano B: histórico recente.
  const episodes = await readHistory(cfg.locale);
  const latest = latestPerSeries(episodes).slice(0, QUEUE_CANDIDATES);

  // 4) Próximo episódio das séries cujo último episódio já terminou (com resultado guardado).
  const next: Record<string, NextState> = {};
  for (const e of latest) if (cfg.next?.[e.seriesId]) next[e.seriesId] = cfg.next[e.seriesId];
  const todo = latest
    .filter(
      (e) =>
        isWatched(e) &&
        needsResolve(next[e.seriesId], e.episodeId, d.now(), NEXT_TTL_MS, NEXT_TTL_EMPTY_MS),
    )
    .slice(0, MAX_RESOLVE_PER_RUN);
  const params = { locale: cfg.locale };
  const worker = async (): Promise<void> => {
    for (let e = todo.shift(); e; e = todo.shift()) {
      if (d.now() - started > (cfg.budgetMs ?? BUDGET_MS)) return;
      try {
        const seasons = normalizeSeasons(
          await get(fill(cfg.seasonsPath, { id: e.seriesId }), params),
        );
        const found = await findNext(
          {
            seasonId: e.seasonId ?? null,
            seasonNumber: e.seasonNumber ?? null,
            sequence: e.sequence ?? null,
            number: e.episodeNumber,
          },
          seasons,
          async (seasonId) =>
            normalizeCatalogEpisodes(await get(fill(cfg.episodesPath, { id: seasonId }), params)),
          d.now(),
        );
        if (found === undefined) continue; // sem dados: a série fica na fila como está
        next[e.seriesId] = { forEpisodeId: e.episodeId, next: found, checkedAt: d.now() };
      } catch (err) {
        if (err instanceof BgError && err.code === 'SESSION') throw err;
        // falha só dessa série: segue com as outras
      }
    }
  };
  await Promise.all(Array.from({ length: QUEUE_CONCURRENCY }, () => worker()));

  // 5) Fila final, no formato dos widgets.
  return {
    items: toWidgetPayload(continueWatching(episodes, 10, next)),
    next,
    accountId,
    source: 'history',
    radar: cfg.radar ? (radarData(episodes) ?? undefined) : undefined,
  };
}
