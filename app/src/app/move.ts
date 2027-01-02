import { registerPlugin } from '@capacitor/core';
import { Episode } from './models';

/**
 * Ponte com o plugin Android `Move`: o app mudou de nome interno, e para o Android o novo é outro app.
 * O antigo deixa uma cópia do histórico; o novo a lê e oferece desinstalar o antigo.
 */
export interface MovePlugin {
  /** `isOld`: este é o app antigo. `oldInstalled`: este é o novo, e o antigo ainda está no celular. */
  status(): Promise<{ isOld: boolean; oldInstalled: boolean }>;
  save(opts: { data?: string }): Promise<void>;
  read(): Promise<{ data?: string }>;
  uninstallOld(): Promise<void>;
}

export const Move = registerPlugin<MovePlugin>('Move');

export interface MovedHistory {
  /** Conta da Crunchyroll dona do histórico: outra conta não herda. */
  owner: string;
  episodes: Episode[];
}

/** Lê a cópia deixada pelo app antigo; null se não serve (vazia, corrompida ou sem dono). */
export function parseMoved(data: string | undefined): MovedHistory | null {
  try {
    const v = JSON.parse(data ?? 'null');
    if (typeof v?.owner !== 'string' || !v.owner || !Array.isArray(v.episodes)) return null;
    const episodes = (v.episodes as Episode[]).filter(
      (e) => typeof e?.episodeId === 'string' && typeof e.seriesId === 'string',
    );
    return episodes.length > 0 ? { owner: v.owner, episodes } : null;
  } catch {
    return null;
  }
}
