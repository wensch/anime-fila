import { Injectable, computed, inject, signal } from '@angular/core';
import { WATCHING_DAYS } from '../endpoints';
import { WatchingItem, watchingNow } from '../history';
import { buildAnimeListHtml, pdfFileName } from '../pdf';
import { plural } from '../text';
import { DataStore } from './data.store';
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
