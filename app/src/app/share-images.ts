import { registerPlugin } from '@capacitor/core';

/** Ponte com o plugin Android `ShareImages`: compartilha imagens e o vídeo salvos em cache/recap/. */
export interface ShareImagesPlugin {
  share(opts: { names: string[] }): Promise<void>;
  /** Não deixa a tela apagar enquanto o vídeo é montado. */
  keepScreenOn(opts: { on: boolean }): Promise<void>;
}

export const ShareImages = registerPlugin<ShareImagesPlugin>('ShareImages');
