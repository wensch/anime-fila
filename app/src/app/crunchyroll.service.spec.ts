import '@angular/compiler';
import { Injector } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Sem plataforma nativa: o serviço usa CapacitorHttp, que aqui é simulado.
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
  CapacitorHttp: { request: vi.fn() },
  registerPlugin: () => ({}),
}));

import { CapacitorHttp } from '@capacitor/core';
import { ApiError, CrunchyrollService, SessionExpiredError } from './crunchyroll.service';
import { DiagnosticsService } from './diagnostics.service';
import { SettingsService } from './settings.service';

const request = CapacitorHttp.request as unknown as ReturnType<typeof vi.fn>;

class MemoryStorage {
  private m = new Map<string, string>();
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, v);
  removeItem = (k: string) => void this.m.delete(k);
}

const item = (id: string, sid = 'S1') => ({
  date_played: '2026-09-01T00:00:00Z',
  panel: {
    id,
    title: id,
    episode_metadata: { series_id: sid, series_title: sid, episode_number: 1 },
    images: {},
  },
});
const ok = (data: unknown, status = 200) => ({ status, data });

function setup() {
  (globalThis as any).localStorage = new MemoryStorage();
  const injector = Injector.create({
    providers: [
      { provide: SettingsService, useClass: SettingsService, deps: [] },
      { provide: DiagnosticsService, useClass: DiagnosticsService, deps: [] },
      { provide: CrunchyrollService, useClass: CrunchyrollService, deps: [] },
    ],
  });
  const settings = injector.get(SettingsService);
  settings.setSession({ accessToken: 'tok', expiresAt: Date.now() + 3_600_000, accountId: 'acc' });
  return { cr: injector.get(CrunchyrollService), settings };
}

const path = (call: unknown[]) => new URL((call[0] as { url: string }).url).pathname;
const method = (call: unknown[]) => (call[0] as { method: string }).method;

beforeEach(() => {
  request.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('listHistory', () => {
  it('pagina até uma página incompleta e remove repetidos', async () => {
    const { cr } = setup();
    const page1 = Array.from({ length: 100 }, (_, i) => item('e' + i));
    const page2 = [item('e99'), ...Array.from({ length: 20 }, (_, i) => item('x' + i))]; // e99 repete
    request.mockResolvedValueOnce(ok({ data: page1 })).mockResolvedValueOnce(ok({ data: page2 }));
    const eps = await cr.listHistory(500);
    expect(eps).toHaveLength(120);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('respeita o limite pedido', async () => {
    const { cr } = setup();
    request.mockResolvedValue(
      ok({ data: Array.from({ length: 100 }, (_, i) => item('e' + i + Math.random())) }),
    );
    expect(await cr.listHistory(100)).toHaveLength(100);
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe('autenticação e tentativas', () => {
  it('no 401 renova o token pelo cookie e repete a chamada', async () => {
    const { cr, settings } = setup();
    request.mockImplementation(async (opts: { url: string; headers: Record<string, string> }) => {
      const p = new URL(opts.url).pathname;
      if (p === '/auth/v1/token')
        return ok({ access_token: 'novo', expires_in: 300, account_id: 'acc' });
      return opts.headers['Authorization'] === 'Bearer novo'
        ? ok({ data: [item('a')] })
        : ok({}, 401);
    });
    const eps = await cr.listHistory(10);
    expect(eps).toHaveLength(1);
    expect(settings.session()?.accessToken).toBe('novo');
    expect(request.mock.calls.filter((c) => path(c) === '/auth/v1/token')).toHaveLength(1);
  });

  it('401 persistente encerra a sessão', async () => {
    const { cr, settings } = setup();
    request.mockImplementation(async (opts: { url: string }) =>
      new URL(opts.url).pathname === '/auth/v1/token'
        ? ok({ access_token: 'x', expires_in: 300 })
        : ok({}, 401),
    );
    await expect(cr.listHistory(10)).rejects.toBeInstanceOf(SessionExpiredError);
    expect(settings.session()).toBeNull();
  });

  it('429 espera e tenta de novo; esgotadas as tentativas vira erro', async () => {
    vi.useFakeTimers();
    const { cr } = setup();
    request.mockResolvedValueOnce(ok({}, 429)).mockResolvedValueOnce(ok({ data: [item('a')] }));
    const p = cr.listHistory(10);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await p).toHaveLength(1);

    request.mockReset();
    request.mockResolvedValue(ok({}, 503));
    const failing = cr.listHistory(10).catch((e) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    const err = await failing;
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(503);
    expect(request).toHaveBeenCalledTimes(4); // 1 + 3 tentativas
  });
});

describe('deleteEpisodes', () => {
  it('reporta progresso e trata 404 como "já não existia"', async () => {
    const { cr } = setup();
    request.mockImplementation(async (opts: { url: string }) =>
      new URL(opts.url).pathname.endsWith('/bad') ? ok({}, 404) : ok(null, 204),
    );
    const progress: number[] = [];
    const ids = ['a', 'b', 'c', 'bad', 'd', 'e', 'f'];
    const out = await cr.deleteEpisodes(ids, { onProgress: (d) => progress.push(d) });
    expect(out.deleted).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(out.missing).toEqual(['bad']); // 404: já não estava no histórico
    expect(out.failed).toEqual([]);
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(7);
    expect(request.mock.calls.every((c) => method(c) === 'DELETE')).toBe(true);
  });

  it('cancelar interrompe entre lotes', async () => {
    const { cr } = setup();
    request.mockResolvedValue(ok(null, 204));
    let cancel = false;
    const ids = Array.from({ length: 20 }, (_, i) => 'e' + i);
    const out = await cr.deleteEpisodes(ids, {
      onProgress: (done) => {
        if (done >= 5) cancel = true;
      },
      isCancelled: () => cancel,
    });
    expect(out.cancelled).toBe(true);
    expect(out.deleted).toHaveLength(5); // só o primeiro lote de 5
  });
});

describe('scanHistory (janela de 1000 da API)', () => {
  const full = (prefix: string) => Array.from({ length: 100 }, (_, i) => item(`${prefix}${i}`));

  it('página além da janela (400) encerra a leitura sem erro e marca capped', async () => {
    const { cr } = setup();
    request
      .mockResolvedValueOnce(ok({ data: full('a') }))
      .mockResolvedValueOnce(ok({ data: full('b') }))
      .mockResolvedValueOnce(ok({ error: 'format_validation_error' }, 400));
    const r = await cr.scanHistory(5000);
    expect(r.episodes).toHaveLength(200);
    expect(r.capped).toBe(true);
  });

  it('400 na primeira página continua sendo erro', async () => {
    const { cr } = setup();
    request.mockResolvedValue(ok({}, 400));
    await expect(cr.scanHistory(100)).rejects.toBeInstanceOf(ApiError);
  });

  it('capped só quando o limite é atingido; página curta = histórico completo', async () => {
    const { cr } = setup();
    request.mockResolvedValueOnce(ok({ data: full('a') }));
    expect((await cr.scanHistory(100)).capped).toBe(true);
    request.mockReset();
    request
      .mockResolvedValueOnce(ok({ data: full('a') }))
      .mockResolvedValueOnce(ok({ data: [item('z')] }));
    const r = await cr.scanHistory(500);
    expect(r.episodes).toHaveLength(101);
    expect(r.capped).toBe(false);
  });
});

describe('correções da revisão', () => {
  it('sessão que cai no meio da remoção devolve o que já foi apagado (sem lançar)', async () => {
    const { cr } = setup();
    let deletes = 0;
    request.mockImplementation(async (opts: { url: string; method: string }) => {
      if (new URL(opts.url).pathname === '/auth/v1/token') return ok({}, 401);
      if (opts.method === 'DELETE') return ++deletes <= 5 ? ok(null, 204) : ok({}, 401);
      return ok({});
    });
    const ids = Array.from({ length: 12 }, (_, i) => 'e' + i);
    const out = await cr.deleteEpisodes(ids);
    expect(out.expired).toBe(true);
    expect(out.deleted).toHaveLength(5);
  });

  it('429 ao renovar o token não derruba a sessão', async () => {
    const { cr, settings } = setup();
    request.mockImplementation(async (opts: { url: string }) =>
      new URL(opts.url).pathname === '/auth/v1/token' ? ok({}, 429) : ok({}, 401),
    );
    const err = await cr.listHistory(10).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(429);
    expect(settings.session()).not.toBeNull();
  });

  it('sair da conta durante a renovação do token não recria a sessão', async () => {
    const { cr, settings } = setup();
    settings.setSession({ accessToken: 'velho', expiresAt: 1, accountId: 'acc' });
    let release: (v: unknown) => void = () => {};
    request.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const pending = cr.listHistory(10).catch((e) => e);
    await Promise.resolve();
    await cr.logout();
    release(ok({ access_token: 'novo', expires_in: 300, account_id: 'acc' }));
    const err = await pending;
    expect(err).toBeInstanceOf(SessionExpiredError);
    expect(settings.session()).toBeNull();
  });

  it('configurações avançadas: grava só o que mudou e o resto acompanha os padrões', async () => {
    const { settings } = setup();
    const { DEFAULT_CONFIG } = await import('./endpoints');
    settings.setConfig({ ...DEFAULT_CONFIG, locale: 'en-US' });
    const stored = JSON.parse((globalThis as any).localStorage.getItem('crunchysync.v2'));
    expect(stored.config).toEqual({ locale: 'en-US' });
    const again = new SettingsService();
    expect(again.config().locale).toBe('en-US');
    expect(again.config().historyPath).toBe(DEFAULT_CONFIG.historyPath);
  });
});

describe('janela maior e catálogo', () => {
  const full = (prefix: string, n = 100) =>
    Array.from({ length: n }, (_, i) => item(`${prefix}${i}`));
  const sizeOf = (call: unknown[]) =>
    new URL((call[0] as { url: string }).url).searchParams.get('page_size');

  it('tenta página grande primeiro e a usa se a API aceitar', async () => {
    const { cr } = setup();
    request
      .mockResolvedValueOnce(ok({ data: full('a', 500) }))
      .mockResolvedValueOnce(ok({ data: full('b', 200) }));
    const r = await cr.scanHistory(1000);
    expect(sizeOf(request.mock.calls[0])).toBe('500');
    expect(r.episodes).toHaveLength(700);
    expect(r.capped).toBe(false);
  });

  it('se a API limita a 100, segue com páginas de 100 sem perder nada', async () => {
    const { cr } = setup();
    request
      .mockResolvedValueOnce(ok({ data: full('a') })) // pediu 500, veio 100
      .mockResolvedValueOnce(ok({ data: full('b') }))
      .mockResolvedValueOnce(ok({ data: full('c', 30) }));
    const r = await cr.scanHistory(1000);
    expect(r.episodes).toHaveLength(230);
    expect(sizeOf(request.mock.calls[1])).toBe('100');
  });

  it('página grande recusada (400) volta para 100 e lembra', async () => {
    const { cr } = setup();
    request
      .mockResolvedValueOnce(ok({ error: 'format_validation_error' }, 400))
      .mockResolvedValueOnce(ok({ data: full('a', 40) }));
    const r = await cr.scanHistory(1000);
    expect(r.episodes).toHaveLength(40);
    expect(sizeOf(request.mock.calls[1])).toBe('100');
    request.mockResolvedValueOnce(ok({ data: full('z', 5) }));
    await cr.scanHistory(1000);
    expect(sizeOf(request.mock.calls[2])).toBe('100'); // não tenta de novo
  });

  it('getCatalogEpisodeIds junta episódios e versões dubladas de todas as temporadas', async () => {
    const { cr } = setup();
    request.mockImplementation(async (opts: { url: string }) => {
      const p = new URL(opts.url).pathname;
      if (p.endsWith('/series/S1/seasons')) return ok({ data: [{ id: 'T1' }, { id: 'T2' }] });
      if (p.endsWith('/seasons/T1/episodes')) {
        return ok({ data: [{ id: 'e1', versions: [{ guid: 'e1-dub' }] }, { id: 'e2' }] });
      }
      if (p.endsWith('/seasons/T2/episodes')) return ok({ data: [{ id: 'e3' }] });
      return ok({}, 404);
    });
    expect((await cr.getCatalogEpisodeIds('S1')).sort()).toEqual(['e1', 'e1-dub', 'e2', 'e3']);
  });

  it('catálogo que falha devolve o que tem, sem lançar', async () => {
    const { cr } = setup();
    request.mockResolvedValue(ok({}, 404));
    expect(await cr.getCatalogEpisodeIds('S1')).toEqual([]);
  });

  it('a sonda só faz GET e registra a forma, não valores', async () => {
    const { cr } = setup();
    request.mockResolvedValue(ok({ total: 3, data: [{ secret: 'valor-pessoal' }] }));
    await cr.probeApi({ episodeIds: ['e1'], seriesId: 'S1' });
    expect(request.mock.calls.every((c) => method(c) === 'GET')).toBe(true);
    const log = (cr as any).diag.asText() as string;
    expect(log).toContain('SONDA fila (watchlist)');
    expect(log).not.toContain('valor-pessoal');
  });
});

describe('resolveNext (fila)', () => {
  const episode = {
    episodeId: 'e9',
    seriesId: 'S1',
    seriesTitle: 'Série',
    episodeTitle: null,
    episodeNumber: 9,
    coverUrl: null,
    watchedAt: '2026-10-01T00:00:00Z',
    seasonId: 'T1',
    seasonNumber: 1,
    sequence: 9,
  };
  const catalog = (episodes: unknown[]) =>
    request.mockImplementation(async (opts: { url: string }) => {
      const p = new URL(opts.url).pathname;
      if (p.endsWith('/series/S1/seasons')) return ok({ data: [{ id: 'T1', season_number: 1 }] });
      if (p.endsWith('/seasons/T1/episodes')) return ok({ data: episodes });
      return ok({}, 404);
    });

  it('acha o próximo episódio lançado', async () => {
    const { cr } = setup();
    catalog([
      {
        id: 'e9',
        episode_number: 9,
        sequence_number: 9,
        premium_available_date: '2026-01-01T00:00:00Z',
      },
      {
        id: 'e10',
        episode_number: 10,
        sequence_number: 10,
        premium_available_date: '2026-10-08T00:00:00Z',
      },
    ]);
    const n = await cr.resolveNext(episode, Date.parse('2026-10-10T00:00:00Z'));
    expect(n?.episodeId).toBe('e10');
    expect(request.mock.calls.every((c) => method(c) === 'GET')).toBe(true);
  });

  it('série terminada devolve null', async () => {
    const { cr } = setup();
    catalog([{ id: 'e9', episode_number: 9, sequence_number: 9 }]);
    expect(await cr.resolveNext(episode)).toBeNull();
  });

  it('erro do catálogo é lançado (a série fica na fila e tenta depois)', async () => {
    const { cr } = setup();
    request.mockResolvedValue(ok({}, 404));
    await expect(cr.resolveNext(episode)).rejects.toBeInstanceOf(ApiError);
  });
});

describe('formato inesperado e privacidade', () => {
  it('itens que o app não reconhece viram erro, não "histórico vazio"', async () => {
    const { cr } = setup();
    request.mockResolvedValue(ok({ data: [{ panel: { id: 'x', episode_metadata: {} } }] }));
    const err = await cr.scanHistory(100).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).toContain('formato');
    expect((cr as any).diag.asText()).toContain('formato inesperado');
  });

  it('histórico realmente vazio continua sendo vazio (sem erro)', async () => {
    const { cr } = setup();
    request.mockResolvedValue(ok({ data: [] }));
    expect((await cr.scanHistory(100)).episodes).toEqual([]);
  });

  it('o código da conta não aparece no aviso de erro nem no registro', async () => {
    const { cr, settings } = setup();
    settings.setSession({
      accessToken: 'tok',
      expiresAt: Date.now() + 3_600_000,
      accountId: 'conta-12345',
    });
    request.mockResolvedValue(ok({}, 404));
    const err = await cr.scanHistory(100).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).not.toContain('conta-12345');
    expect((cr as any).diag.asText()).not.toContain('conta-12345');
    expect((err as ApiError).message).toContain('{conta}');
  });
});

describe('perfis', () => {
  /** Conta com dois perfis: o cookie abre sempre no João. */
  const account = (over: { denyBia?: boolean } = {}) => {
    const sent: URLSearchParams[] = [];
    request.mockImplementation(
      async (o: { url: string; data?: string; headers: Record<string, string> }) => {
        const p = new URL(o.url).pathname;
        if (p === '/auth/v1/token') {
          const f = new URLSearchParams(o.data);
          sent.push(f);
          if (f.get('grant_type') === 'etp_rt_cookie')
            return ok({
              access_token: 'joao',
              refresh_token: 'r1',
              profile_id: 'P-joao',
              account_id: 'acc',
              expires_in: 300,
            });
          return over.denyBia
            ? ok({}, 401)
            : ok({ access_token: 'bia', profile_id: f.get('profile_id'), expires_in: 300 });
        }
        if (p.endsWith('/multiprofile'))
          return ok({
            profiles: [
              { profile_id: 'P-joao', profile_name: 'João', is_selected: true },
              { profile_id: 'P-bia', profile_name: 'Bia' },
            ],
          });
        return ok({ data: [item(o.headers['Authorization'] === 'Bearer bia' ? 'bia' : 'joao')] });
      },
    );
    return sent;
  };
  const bia = { id: 'P-bia', name: 'Bia' };

  it('lista os perfis e diz em qual o site abre', async () => {
    const { cr } = setup();
    account();
    expect(await cr.listProfiles()).toEqual({
      profiles: [{ id: 'P-joao', name: 'João' }, bia],
      current: 'P-joao',
    });
  });

  it('o histórico passa a ser do perfil escolhido, também depois de renovar o token', async () => {
    const { cr, settings } = setup();
    const sent = account();
    await cr.useProfile(bia);
    expect(sent[1].get('grant_type')).toBe('refresh_token_profile_id');
    expect(sent[1].get('refresh_token')).toBe('r1');
    expect((await cr.listHistory(10))[0].episodeId).toBe('bia');
    expect(settings.session()?.accountId).toBe('acc');
    settings.setSession({ ...settings.session()!, expiresAt: 0 });
    expect((await cr.listHistory(10))[0].episodeId).toBe('bia');
  });

  it('se o perfil não abre, nunca segue no de outra pessoa nem encerra a sessão', async () => {
    const { cr, settings } = setup();
    account({ denyBia: true });
    await expect(cr.useProfile(bia)).rejects.toMatchObject({ code: 'PROFILE' });
    expect(settings.profile()).toBeNull();
    settings.setProfile(bia);
    settings.setSession({ ...settings.session()!, expiresAt: 0 });
    await expect(cr.listHistory(10)).rejects.toMatchObject({ code: 'PROFILE' });
    expect(settings.session()).not.toBeNull();
  });
});
