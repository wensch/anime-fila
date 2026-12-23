import { Injectable, computed, inject, signal } from '@angular/core';
import { Browser } from '@capacitor/browser';
import { WATCHING_DAYS } from '../endpoints';
import { WatchingItem, watchingNow } from '../history';
import { buildAnimeListHtml, pdfFileName } from '../pdf';
import { buildAnimeListText } from '../list-text';
import { radarUrl } from '../radar';
import { plural, relativeTime } from '../text';
import { DataStore } from './data.store';
import { copyText } from './copy-text';
import { NoticeService } from './notice.service';
import { printPdf } from './print-pdf';

/** "Assistindo agora": os animes com episódio visto nos últimos dias, com o próximo se já saiu. */
@Injectable({ providedIn: 'root' })
export class WatchingState {
  private readonly data = inject(DataStore);
  private readonly notice = inject(NoticeService);

  readonly days = WATCHING_DAYS;
  readonly exportingPdf = signal(false);

  readonly items = computed<WatchingItem[]>(() => {
    const covers = this.data.covers();
    return watchingNow(this.data.episodes(), this.data.queueItems(), Date.now(), this.days).map(
      (i) => ({ ...i, coverUrl: covers[i.seriesId] ?? i.coverUrl }),
    );
  });
  readonly summary = computed(
    () => `${plural(this.items().length, 'anime', 'animes')} nos últimos ${this.days} dias`,
  );

  /** Copia a lista em Markdown (com o último episódio visto e o próximo, se já saiu). */
  async copyList(): Promise<void> {
    const items = this.items();
    if (items.length === 0) return;
    const text = buildAnimeListText({
      title: 'Animes que estou assistindo',
      subtitle: this.summary(),
      items: items.map((i) => ({
        title: i.title,
        note: [
          i.lastEpisode !== null ? `Ep. ${i.lastEpisode}` : '',
          relativeTime(i.lastWatchedAt),
          i.next?.episodeNumber != null ? `Ep. ${i.next.episodeNumber} disponível` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      })),
      generatedAt: new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }),
    });
    await copyText(this.notice, text);
  }

  /** Abre o Radar de Animes no navegador com o histórico inteiro; lá a pessoa confere antes de salvar. */
  async sendToRadar(): Promise<void> {
    const url = radarUrl(this.data.episodes());
    if (url === null) {
      this.notice.show('Nenhum episódio terminado para enviar.');
      return;
    }
    try {
      await Browser.open({ url });
    } catch {
      this.notice.show('Não consegui abrir o Radar no navegador.');
    }
  }

  async exportPdf(): Promise<void> {
    const items = this.items();
    if (items.length === 0 || this.exportingPdf()) return;
    const title = 'Animes que estou assistindo';
    const html = buildAnimeListHtml({
      title,
      subtitle: this.summary(),
      items: items.map((i) => ({ title: i.title, coverUrl: i.coverUrl })),
      generatedAt: new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }),
    });
    this.exportingPdf.set(true);
    try {
      await printPdf(this.notice, html, pdfFileName(title));
    } finally {
      this.exportingPdf.set(false);
    }
  }
}
