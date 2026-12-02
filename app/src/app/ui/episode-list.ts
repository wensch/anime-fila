import { DatePipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { DataStore } from '../state/data.store';
import { HistoryState } from '../state/history.state';
import { NoticeService } from '../state/notice.service';
import { openEpisode } from '../state/open-episode';
import { plural } from '../text';

/** Lista de episódios do histórico, com caixinhas para remover vários de uma vez. */
@Component({
  selector: 'app-episode-list',
  imports: [DatePipe],
  templateUrl: './episode-list.html',
})
export class EpisodeList {
  private readonly notice = inject(NoticeService);
  protected readonly data = inject(DataStore);
  protected readonly h = inject(HistoryState);
  protected readonly plural = plural;

  protected openEpisode(episodeId: string): Promise<void> {
    return openEpisode(this.notice, episodeId);
  }
}
