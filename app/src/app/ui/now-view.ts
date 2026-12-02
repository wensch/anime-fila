import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Component, inject } from '@angular/core';
import { SettingsService } from '../settings.service';
import { DataStore } from '../state/data.store';
import { NoticeService } from '../state/notice.service';
import { openEpisode } from '../state/open-episode';
import { WidgetSync } from '../state/widget-sync.service';
import { relativeTime } from '../text';

/** Agora: "Continuar assistindo" (a mesma lista dos widgets), com o estilo e o tamanho escolhidos. */
@Component({
  selector: 'app-now-view',
  imports: [DatePipe, NgTemplateOutlet],
  templateUrl: './now-view.html',
})
export class NowView {
  private readonly notice = inject(NoticeService);
  protected readonly data = inject(DataStore);
  protected readonly w = inject(WidgetSync);
  protected readonly settings = inject(SettingsService);
  protected readonly relative = (iso: string | null) => relativeTime(iso);

  protected openEpisode(episodeId: string): Promise<void> {
    return openEpisode(this.notice, episodeId);
  }
}
