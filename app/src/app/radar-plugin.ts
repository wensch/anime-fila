import { registerPlugin } from '@capacitor/core';

export interface RadarStatus {
  connected: boolean;
  /** Último envio que deu certo (ms), ou 0. */
  lastOk: number;
  /** Quantos animes o último envio ajustou. */
  changed: number;
  /** Séries que o Radar não reconheceu e esperam uma escolha lá. */
  doubts: number;
  error: string;
}

/** Ponte com o plugin Android `Radar`: guarda o código do aparelho e envia o que foi visto. */
export interface RadarPlugin {
  status(): Promise<RadarStatus>;
  connect(opts: { token: string }): Promise<RadarStatus>;
  disconnect(): Promise<RadarStatus>;
  /** Volta para onde a pessoa estava (o Radar, no navegador). */
  goBack(): Promise<void>;
  /** Só envia se algo mudou desde a última vez; `force` manda de novo. */
  send(opts: { data: string; force?: boolean }): Promise<RadarStatus>;
}

export const Radar = registerPlugin<RadarPlugin>('Radar');
