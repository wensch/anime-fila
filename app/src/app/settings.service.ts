import { Injectable, signal } from '@angular/core';
import { Episode, SeriesMeta } from './models';
import { ContinueItem, slimForStorage } from './history';
import type { Profile } from './profiles';
import type { NextState } from './queue';
import {
  DEFAULT_WIDGET_SIZE,
  DEFAULT_WIDGET_STYLE,
  WidgetSize,
  WidgetStyle,
  isWidgetSize,
  isWidgetStyle,
} from './widget';
import {
  ApiConfig,
  DEFAULT_CONFIG,
  DEFAULT_MAX_EPISODES,
  EPISODE_LIMITS,
  isCrunchyrollUrl,
} from './endpoints';

export interface Session {
  accessToken: string;
  /** epoch ms */
  expiresAt: number;
  accountId: string | null;
}

const KEY = 'crunchysync.v2';
const KEY_COVERS = 'crunchysync.covers';
const KEY_HISTORY = 'crunchysync.history';
const KEY_NEXT = 'crunchysync.next';
const KEY_OWNER = 'crunchysync.historyOwner';
const KEY_QUEUE = 'crunchysync.queue';
const KEY_META = 'crunchysync.meta';

interface Stored {
  session: Session | null;
  profile: Profile | null;
  config: ApiConfig;
  deviceId: string;
  maxEpisodes: number;
  widgetStyle: WidgetStyle;
  widgetSize: WidgetSize;
}

/** Um endereço base que não é da Crunchyroll (guardado por engano ou adulterado) volta ao padrão. */
function safeConfig(cfg: ApiConfig): ApiConfig {
  return isCrunchyrollUrl(cfg.baseUrl) ? cfg : { ...cfg, baseUrl: DEFAULT_CONFIG.baseUrl };
}

function load(): Stored {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (parsed) {
      return {
        session: parsed.session ?? null,
        profile: typeof parsed.profile?.id === 'string' ? parsed.profile : null,
        config: safeConfig({ ...DEFAULT_CONFIG, ...parsed.config }),
        deviceId: parsed.deviceId || crypto.randomUUID(),
        maxEpisodes: EPISODE_LIMITS.includes(parsed.maxEpisodes)
          ? parsed.maxEpisodes
          : DEFAULT_MAX_EPISODES,
        widgetStyle: isWidgetStyle(parsed.widgetStyle) ? parsed.widgetStyle : DEFAULT_WIDGET_STYLE,
        widgetSize: isWidgetSize(parsed.widgetSize) ? parsed.widgetSize : DEFAULT_WIDGET_SIZE,
      };
    }
  } catch {
    /* armazenamento indisponível ou corrompido */
  }
  return {
    session: null,
    profile: null,
    config: { ...DEFAULT_CONFIG },
    deviceId: crypto.randomUUID(),
    maxEpisodes: DEFAULT_MAX_EPISODES,
    widgetStyle: DEFAULT_WIDGET_STYLE,
    widgetSize: DEFAULT_WIDGET_SIZE,
  };
}

/**
 * Guarda no aparelho a sessão (tokens) e a configuração da API.
 * A senha nunca passa pelo app: o login acontece na página da Crunchyroll.
 */
@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly initial = load();
  readonly session = signal<Session | null>(this.initial.session);
  /** O perfil da Crunchyroll escolhido (null = ainda não se sabe; vale o que o site abrir). */
  readonly profile = signal<Profile | null>(this.initial.profile);
  readonly config = signal<ApiConfig>(this.initial.config);
  readonly deviceId = this.initial.deviceId;
  /** Quantos episódios do histórico carregar (filtro "Carregar até"). */
  readonly maxEpisodes = signal(this.initial.maxEpisodes);

  setSession(session: Session | null): void {
    this.session.set(session);
    this.persist();
  }

  setProfile(profile: Profile | null): void {
    this.profile.set(profile);
    this.persist();
  }

  setConfig(config: ApiConfig): void {
    this.config.set(config);
    this.persist();
  }

  /** Cache seriesId -> URL da capa oficial (não é segredo; evita refazer as chamadas). */
  loadCovers(): Record<string, string> {
    try {
      return JSON.parse(localStorage.getItem(KEY_COVERS) ?? '{}') ?? {};
    } catch {
      return {};
    }
  }

  saveCovers(covers: Record<string, string>): void {
    try {
      localStorage.setItem(KEY_COVERS, JSON.stringify(covers));
    } catch {
      /* sem armazenamento: refaz na próxima abertura */
    }
  }

  /** Última lista de episódios carregada: mostrada na hora ao abrir, enquanto atualiza. */
  loadHistoryCache(): Episode[] {
    try {
      const v = JSON.parse(localStorage.getItem(KEY_HISTORY) ?? '[]');
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }

  /** De qual conta é o histórico guardado (null = não se sabe): outra conta não herda o acumulado. */
  historyOwner(): string | null {
    try {
      return localStorage.getItem(KEY_OWNER);
    } catch {
      return null;
    }
  }

  saveHistoryCache(episodes: Episode[]): void {
    try {
      const owner = this.session()?.accountId;
      if (owner) localStorage.setItem(KEY_OWNER, owner);
    } catch {
      /* sem armazenamento */
    }
    const slim = slimForStorage(episodes);
    try {
      localStorage.setItem(KEY_HISTORY, JSON.stringify(slim));
    } catch {
      try {
        // Sem espaço para tudo: guarda os mais recentes.
        localStorage.setItem(KEY_HISTORY, JSON.stringify(slim.slice(0, 2000)));
      } catch {
        /* sem armazenamento: abre sem cache */
      }
    }
  }

  /** Diz de quem é o histórico que veio do app antigo, antes de a pessoa entrar neste. */
  setHistoryOwner(owner: string): void {
    try {
      localStorage.setItem(KEY_OWNER, owner);
    } catch {
      /* sem armazenamento */
    }
  }

  clearHistoryCache(): void {
    try {
      localStorage.removeItem(KEY_OWNER);
      localStorage.removeItem(KEY_HISTORY);
    } catch {
      /* ignora */
    }
  }

  /** Aparência do widget "Continuar assistindo". */
  readonly widgetStyle = signal<WidgetStyle>(this.initial.widgetStyle);
  readonly widgetSize = signal<WidgetSize>(this.initial.widgetSize);

  setWidgetStyle(v: WidgetStyle): void {
    this.widgetStyle.set(v);
    this.persist();
  }

  setWidgetSize(v: WidgetSize): void {
    this.widgetSize.set(v);
    this.persist();
  }

  /** Temporada e gêneros de cada série (do catálogo), guardados para não consultar de novo. */
  loadMeta(): Record<string, SeriesMeta> {
    try {
      const v = JSON.parse(localStorage.getItem(KEY_META) ?? '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch {
      return {};
    }
  }

  saveMeta(meta: Record<string, SeriesMeta>): void {
    try {
      localStorage.setItem(KEY_META, JSON.stringify(meta));
    } catch {
      /* sem armazenamento: busca de novo na próxima abertura */
    }
  }

  /** Última fila "Continuar assistindo" da Crunchyroll: aparece na hora ao abrir, enquanto atualiza. */
  loadQueue(): ContinueItem[] | null {
    try {
      const v = JSON.parse(localStorage.getItem(KEY_QUEUE) ?? 'null');
      return Array.isArray(v) ? v : null;
    } catch {
      return null;
    }
  }

  saveQueue(items: ContinueItem[] | null): void {
    try {
      if (items === null) localStorage.removeItem(KEY_QUEUE);
      else localStorage.setItem(KEY_QUEUE, JSON.stringify(items));
    } catch {
      /* sem armazenamento: busca de novo na próxima abertura */
    }
  }

  /** Próximo episódio de cada série (fila "continuar assistindo"), guardado entre aberturas. */
  loadNext(): Record<string, NextState> {
    try {
      const v = JSON.parse(localStorage.getItem(KEY_NEXT) ?? '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch {
      return {};
    }
  }

  saveNext(next: Record<string, NextState>): void {
    try {
      localStorage.setItem(KEY_NEXT, JSON.stringify(next));
    } catch {
      /* sem armazenamento: busca de novo na próxima abertura */
    }
  }

  clearNext(): void {
    try {
      localStorage.removeItem(KEY_NEXT);
    } catch {
      /* ignora */
    }
  }

  setMaxEpisodes(n: number): void {
    this.maxEpisodes.set(n);
    this.persist();
  }

  resetConfig(): void {
    this.setConfig({ ...DEFAULT_CONFIG });
  }

  private persist(): void {
    try {
      // Só o que difere do padrão: assim, correções de padrão em versões futuras chegam a todos.
      const cfg = this.config();
      const overrides = Object.fromEntries(
        (Object.keys(DEFAULT_CONFIG) as (keyof ApiConfig)[])
          .filter((k) => cfg[k] !== DEFAULT_CONFIG[k])
          .map((k) => [k, cfg[k]]),
      );
      const data = {
        session: this.session(),
        profile: this.profile(),
        config: overrides,
        deviceId: this.deviceId,
        maxEpisodes: this.maxEpisodes(),
        widgetStyle: this.widgetStyle(),
        widgetSize: this.widgetSize(),
      };
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch {
      /* sem armazenamento: a sessão vale só até fechar o app */
    }
  }
}
