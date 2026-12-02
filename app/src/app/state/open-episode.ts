import { Capacitor } from '@capacitor/core';
import { ExternalLink, episodeUrl } from '../external-link';
import { NoticeService } from './notice.service';

/** Abre o episódio no aplicativo da Crunchyroll (no navegador, se o app não estiver instalado). */
export async function openEpisode(notice: NoticeService, episodeId: string): Promise<void> {
  try {
    if (Capacitor.isNativePlatform()) {
      const r = await ExternalLink.openEpisode({ episodeId });
      if (!r.app) notice.show('Aplicativo da Crunchyroll não encontrado: abri no navegador.');
    } else {
      window.open(episodeUrl(episodeId), '_blank', 'noopener');
    }
  } catch {
    notice.show('Não consegui abrir o episódio na Crunchyroll.');
  }
}
