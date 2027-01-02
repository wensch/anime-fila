import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { SettingsService } from '../settings.service';
import { DataStore } from '../state/data.store';
import { MoveState } from '../state/move.state';
import { NavService } from '../state/nav.service';
import { NoticeService } from '../state/notice.service';
import { openEpisode } from '../state/open-episode';
import { RadarState } from '../state/radar.state';
import { RecapState } from '../state/recap.state';
import { WatchingState } from '../state/watching.state';
import { WidgetSync } from '../state/widget-sync.service';
import { relativeTime } from '../text';
import { IsekantoTruck } from './isekanto-truck';

/** Agora: "Continuar assistindo" (a mesma lista dos widgets), com o estilo e o tamanho escolhidos. */
@Component({
  selector: 'app-now-view',
  imports: [DatePipe, IsekantoTruck, NgTemplateOutlet],
  templateUrl: './now-view.html',
})
export class NowView {
  private readonly notice = inject(NoticeService);
  protected readonly data = inject(DataStore);
  protected readonly nav = inject(NavService);
  protected readonly w = inject(WidgetSync);
  protected readonly watching = inject(WatchingState);
  protected readonly radar = inject(RadarState);
  protected readonly recap = inject(RecapState);
  protected readonly move = inject(MoveState);
  protected readonly settings = inject(SettingsService);
  protected readonly relative = (iso: string | null) => relativeTime(iso);

  /** Os animes do widget desenhado no banner: a fila e, se ela for curta, os vistos há pouco. */
  protected readonly samples = computed(() => {
    const queue = this.w.items().map((c) => ({
      seriesId: c.seriesId,
      coverUrl: c.coverUrl,
      title: c.seriesTitle,
      episode: c.episodeNumber,
    }));
    const have = new Set(queue.map((c) => c.seriesId));
    const recent = this.watching
      .items()
      .filter((i) => !have.has(i.seriesId))
      .map((i) => ({
        seriesId: i.seriesId,
        coverUrl: i.coverUrl,
        title: i.title,
        episode: i.lastEpisode,
      }));
    return [...queue, ...recent].slice(0, 3);
  });
  /** O relógio da tela inicial desenhada no mesmo banner. */
  protected readonly clock = {
    time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
    day: new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }),
  };
  /** Capa que não carregou: some, em vez do ícone de imagem quebrada. */
  protected hide(e: Event): void {
    (e.target as HTMLElement).style.visibility = 'hidden';
  }
  /** As capas que o caminhão do Isekanto leva no teto, da de cima para a de baixo. */
  protected readonly cargo = computed(() => [
    ...new Set(
      this.watching
        .items()
        .map((i) => this.data.coverSrc(i))
        .filter((src) => src !== null)
        .slice(0, 3),
    ),
  ]);
  protected readonly cargoShape = [
    'w-[56%] rotate-3',
    'w-[66%] -rotate-2 translate-x-1',
    'w-[74%] -rotate-6 -mb-1',
  ];

  protected openEpisode(episodeId: string): Promise<void> {
    return openEpisode(this.notice, episodeId);
  }
}
