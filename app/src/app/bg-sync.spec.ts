import { describe, expect, it } from 'vitest';
import { BgConfig, BgError, run } from './bg-sync';
import { NextState } from './queue';

const NOW = Date.parse('2026-10-10T12:00:00Z');
const iso = (daysAgo: number) => new Date(NOW - daysAgo * 86_400_000).toISOString();

/** Episódio do histórico: todos assistidos por completo, 9º da 1ª temporada. */
const hist = (sid: string, watchedDaysAgo: number, over: Record<string, unknown> = {}) => ({
  date_played: iso(watchedDaysAgo),
  playhead: 1400,
  panel: {
    id: `e-${sid}`,
    title: `Ep ${sid}`,
    episode_metadata: {
      series_id: sid,
      series_title: `Série ${sid}`,
      episode_number: 9,
      season_id: `T-${sid}`,
      season_number: 1,
      sequence_number: 9,
      duration_ms: 1_400_000,
    },
    images: { thumbnail: [[{ width: 640, source: `https://img/${sid}.jpg` }]] },
  },
  ...over,
});

const baseCfg = (next: Record<string, NextState> = {}): BgConfig => ({
  baseUrl: 'https://www.crunchyroll.com',
  basicAuth: 'abc',
  historyPath: '/content/v2/{account}/watch-history',
  seasonsPath: '/content/v2/cms/series/{id}/seasons',
  episodesPath: '/content/v2/cms/seasons/{id}/episodes',
  locale: 'pt-BR',
  accountId: 'acc',
  deviceId: 'dev',
  next,
});

interface World {
  history: unknown[];
  /** corpo (ou status) da lista "Continuar assistindo" da Crunchyroll */
  watchlist?: unknown;
  watchlistStatus?: number;
  /** seriesId -> próximo episódio (ou ausente = terminou) */
  nextOf: Record<string, { id: string; n: number; daysAgo: number } | undefined>;
  tokenStatus?: number;
  failSeries?: string[];
}

function fakeFetch(w: World) {
  const calls: { method: string; path: string }[] = [];
  const json = (data: unknown, status = 200) =>
    ({ ok: status >= 200 && status < 300, status, json: async () => data }) as Response;
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    calls.push({ method, path: url.pathname });
    if (url.pathname === '/auth/v1/token') {
      return w.tokenStatus && w.tokenStatus !== 200
        ? json({}, w.tokenStatus)
        : json({ access_token: 't', account_id: 'acc' });
    }
    if (url.pathname.endsWith('/watchlist')) {
      return w.watchlistStatus && w.watchlistStatus !== 200
        ? json({}, w.watchlistStatus)
        : json(w.watchlist ?? {});
    }
    if (url.pathname.endsWith('/watch-history')) return json({ data: w.history });
    let m = url.pathname.match(/series\/(.+)\/seasons$/);
    if (m) {
      if (w.failSeries?.includes(m[1])) return json({}, 500);
      return json({ data: [{ id: `T-${m[1]}`, season_number: 1 }] });
    }
    m = url.pathname.match(/seasons\/T-(.+)\/episodes$/);
    if (m) {
      const sid = m[1];
      const eps: unknown[] = [
        { id: `e-${sid}`, episode_number: 9, sequence_number: 9, premium_available_date: iso(60) },
      ];
      const n = w.nextOf[sid];
      if (n) {
        eps.push({
          id: n.id,
          title: 'Próximo',
          episode_number: n.n,
          sequence_number: n.n,
          premium_available_date: iso(n.daysAgo),
        });
      }
      return json({ data: eps });
    }
    return json({}, 404);
  }) as typeof fetch;
  return { f, calls };
}

const deps = (f: typeof fetch) => ({ fetch: f, now: () => NOW, sleep: async () => {} });

describe('atualização em segundo plano (bg-sync)', () => {
  it('terminada some, com próximo mostra o próximo, na ordem de lançamento', async () => {
    const { f } = fakeFetch({
      history: [hist('A', 1), hist('B', 2), hist('C', 3)],
      nextOf: {
        A: undefined,
        B: { id: 'b10', n: 10, daysAgo: 1 },
        C: { id: 'c10', n: 10, daysAgo: 6 },
      },
    });
    const r = await run(baseCfg(), deps(f));
    expect(r.items.map((i) => i.seriesId)).toEqual(['B', 'C']); // A terminou
    expect(r.items[0]).toMatchObject({ episodeId: 'b10', episode: 'Ep. 10', hasRelease: true });
    expect(r.accountId).toBe('acc');
    expect(r.next['A']).toMatchObject({ forEpisodeId: 'e-A', next: null });
  });

  it('episódio parado no meio continua o mesmo, sem consultar o catálogo', async () => {
    const { f, calls } = fakeFetch({
      history: [hist('A', 1, { playhead: 300 })],
      nextOf: {},
    });
    const r = await run(baseCfg(), deps(f));
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ episodeId: 'e-A', progress: expect.any(Number) });
    expect(calls.some((c) => c.path.includes('/cms/'))).toBe(false);
  });

  it('usa o resultado guardado e não consulta o catálogo de novo', async () => {
    const cached: Record<string, NextState> = {
      A: { forEpisodeId: 'e-A', next: null, checkedAt: NOW - 3_600_000 },
    };
    const { f, calls } = fakeFetch({ history: [hist('A', 1)], nextOf: {} });
    const r = await run(baseCfg(cached), deps(f));
    expect(r.items).toEqual([]);
    expect(calls.some((c) => c.path.includes('/cms/'))).toBe(false);
  });

  it('assistiu o próximo episódio: o resultado velho é descartado e busca de novo', async () => {
    const cached: Record<string, NextState> = {
      A: {
        forEpisodeId: 'e-A-antigo',
        next: { episodeId: 'x', number: 9, title: null, coverUrl: null, releasedAt: null },
        checkedAt: NOW,
      },
    };
    const { f, calls } = fakeFetch({
      history: [hist('A', 0.1)],
      nextOf: { A: { id: 'a10', n: 10, daysAgo: 0.5 } },
    });
    const r = await run(baseCfg(cached), deps(f));
    expect(calls.some((c) => c.path.includes('/cms/'))).toBe(true);
    expect(r.items[0].episodeId).toBe('a10');
  });

  it('falha numa série deixa só ela na fila e não derruba as outras', async () => {
    const { f } = fakeFetch({
      history: [hist('A', 1), hist('B', 2)],
      nextOf: { B: undefined },
      failSeries: ['A'],
    });
    const r = await run(baseCfg(), deps(f));
    expect(r.items.map((i) => i.seriesId)).toEqual(['A']); // A: sem dados, continua; B: terminou
    expect(r.next['A']).toBeUndefined();
  });

  it('sessão expirada vira BgError SESSION (o widget pede para abrir o app)', async () => {
    const { f } = fakeFetch({ history: [], nextOf: {}, tokenStatus: 401 });
    const err = await run(baseCfg(), deps(f)).catch((e) => e);
    expect(err).toBeInstanceOf(BgError);
    expect((err as BgError).code).toBe('SESSION');
  });

  it('só faz GET no catálogo e no histórico (o POST é só o do token)', async () => {
    const { f, calls } = fakeFetch({ history: [hist('A', 1)], nextOf: {} });
    await run(baseCfg(), deps(f));
    const posts = calls.filter((c) => c.method !== 'GET');
    expect(posts).toEqual([{ method: 'POST', path: '/auth/v1/token' }]);
  });

  it('limita quantas séries são consultadas por execução', async () => {
    const history = Array.from({ length: 20 }, (_, i) => hist('S' + i, i + 1));
    const { f, calls } = fakeFetch({ history, nextOf: {} });
    await run(baseCfg(), deps(f));
    const seasonCalls = calls.filter((c) => c.path.endsWith('/seasons')).length;
    expect(seasonCalls).toBe(12);
  });
});

describe('mensagens de erro do segundo plano', () => {
  it('não vazam o código da conta (podem aparecer no widget)', async () => {
    const { f } = fakeFetch({ history: [], nextOf: {}, watchlistStatus: 500 });
    const cfg: BgConfig = {
      ...baseCfg(),
      accountId: 'conta-secreta-123',
      historyPath: '/content/v2/{account}/watch-history',
    };
    // histórico com erro 500 em todas as tentativas
    const failing = (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.pathname === '/auth/v1/token') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ access_token: 't', account_id: 'conta-secreta-123' }),
        } as Response;
      }
      return { ok: false, status: 500, json: async () => ({}) } as Response;
    }) as typeof fetch;
    const err = await run(cfg, deps(failing)).catch((e) => e);
    expect(err).toBeInstanceOf(BgError);
    expect(String((err as Error).message)).toContain('500');
    expect(String((err as Error).message)).not.toContain('conta-secreta-123');
    void f;
  });
});

describe('fonte: lista da Crunchyroll', () => {
  const withList = (): BgConfig => ({
    ...baseCfg(),
    watchlistPath: '/content/v2/discover/{account}/watchlist',
  });
  const entry = (sid: string, over: Record<string, unknown> = {}) => ({
    fully_watched: false,
    playhead: 0,
    panel: {
      id: `w-${sid}`,
      title: `Ep ${sid}`,
      episode_metadata: {
        series_id: sid,
        series_title: `Série ${sid}`,
        episode_number: 4,
        duration_ms: 1_400_000,
        premium_available_date: iso(1),
      },
      images: {},
    },
    ...over,
  });

  it('usa a lista da Crunchyroll e nem consulta histórico nem catálogo', async () => {
    const { f, calls } = fakeFetch({
      history: [hist('A', 1)],
      nextOf: {},
      watchlist: { data: [entry('X'), entry('Y', { fully_watched: true })] },
    });
    const r = await run(withList(), deps(f));
    expect(r.source).toBe('watchlist');
    expect(r.items.map((i) => i.seriesId)).toEqual(['X']); // Y já terminou
    expect(calls.some((c) => c.path.endsWith('/watch-history'))).toBe(false);
    expect(calls.some((c) => c.path.includes('/cms/'))).toBe(false);
  });

  it('ligado ao Radar, manda também o que foi visto; sem ele, não lê o histórico', async () => {
    const world: World = {
      history: [hist('A', 1), hist('B', 2, { playhead: 200 })],
      nextOf: {},
      watchlist: { data: [entry('X')] },
    };
    const on = await run({ ...withList(), radar: true }, deps(fakeFetch(world).f));
    const b64 = on.radar!.replace(/-/g, '+').replace(/_/g, '/');
    const sent = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))),
    );
    expect(sent.s.map((r: unknown[]) => [r[0], r[2], r[3]])).toEqual([['A', 1, 9]]); // B parou no meio
    expect(on.items.map((i) => i.seriesId)).toEqual(['X']);
    expect((await run(withList(), deps(fakeFetch(world).f))).radar).toBeUndefined();
  });

  it('lista vazia da Crunchyroll vale: nada para continuar (não volta ao histórico)', async () => {
    const { f } = fakeFetch({ history: [hist('A', 1)], nextOf: {}, watchlist: { data: [] } });
    const r = await run(withList(), deps(f));
    expect(r.items).toEqual([]);
    expect(r.source).toBe('watchlist');
  });

  it('erro ou formato inesperado: cai no histórico (plano B)', async () => {
    for (const w of [{ watchlistStatus: 404 }, { watchlist: { oops: true } }]) {
      const { f } = fakeFetch({ history: [hist('A', 1, { playhead: 300 })], nextOf: {}, ...w });
      const r = await run(withList(), deps(f));
      expect(r.source).toBe('history');
      expect(r.items.map((i) => i.seriesId)).toEqual(['A']);
    }
  });

  it('sessão expirada na lista vira erro de sessão', async () => {
    const { f } = fakeFetch({ history: [], nextOf: {}, watchlistStatus: 401 });
    const err = await run(withList(), deps(f)).catch((e) => e);
    expect((err as BgError).code).toBe('SESSION');
  });
});

describe('padrões da API vêm de um único lugar (endpoints.ts)', () => {
  it('configuração só com o aparelho (sem endereços) usa os padrões', async () => {
    const { f, calls } = fakeFetch({
      history: [hist('A', 1, { playhead: 300 })],
      nextOf: {},
      watchlistStatus: 404,
    });
    const cfg = { accountId: null, deviceId: 'dev', next: {} } as unknown as BgConfig;
    const r = await run(cfg, deps(f));
    expect(r.items.map((i) => i.seriesId)).toEqual(['A']);
    const paths = calls.map((c) => c.path);
    expect(paths).toContain('/auth/v1/token');
    expect(paths.some((p) => p.endsWith('/watchlist'))).toBe(true); // tenta a lista da Crunchyroll primeiro
    expect(paths.some((p) => p.endsWith('/watch-history'))).toBe(true); // e cai no histórico
  });

  it('valores nulos enviados pelo Android não apagam os padrões', async () => {
    const { f } = fakeFetch({ history: [], nextOf: {}, watchlistStatus: 404 });
    const cfg = {
      ...baseCfg(),
      historyPath: null,
      watchlistPath: undefined,
    } as unknown as BgConfig;
    const r = await run(cfg, deps(f));
    expect(r.source).toBe('history');
  });
});

describe('perfil escolhido', () => {
  const world = (own: unknown) => {
    const used: string[] = [];
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      const json = (data: unknown) =>
        ({ ok: true, status: 200, json: async () => data }) as Response;
      if (String(input).includes('/auth/v1/token'))
        return String(init?.body).includes('grant_type=etp_rt_cookie')
          ? json({ access_token: 'joao', refresh_token: 'r', profile_id: 'J', account_id: 'acc' })
          : json(own);
      used.push((init?.headers as Record<string, string>)['Authorization']);
      return json({ data: [] });
    }) as typeof fetch;
    return { f, used };
  };

  it('os widgets buscam só com o token do perfil', async () => {
    const w = world({ access_token: 'bia', profile_id: 'B' });
    await run({ ...baseCfg(), profileId: 'B' }, { fetch: w.f, now: () => NOW });
    expect(new Set(w.used)).toEqual(new Set(['Bearer bia']));
  });

  it('se o perfil não abre, não busca nada', async () => {
    const w = world({});
    await expect(
      run({ ...baseCfg(), profileId: 'B' }, { fetch: w.f, now: () => NOW }),
    ).rejects.toBeInstanceOf(BgError);
    expect(w.used).toEqual([]);
  });
});
