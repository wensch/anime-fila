import { registerPlugin } from '@capacitor/core';

/** Ponte com o plugin Android `ShareImages`: compartilha imagens salvas em cache/recap/. */
export interface ShareImagesPlugin {
  share(opts: { names: string[] }): Promise<void>;
}

export const ShareImages = registerPlugin<ShareImagesPlugin>('ShareImages');
