import { DatePipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { EPISODE_LIMITS, limitLabel } from '../endpoints';
import { SettingsService } from '../settings.service';
import { DataStore } from '../state/data.store';
import { HistoryState } from '../state/history.state';
import { RemovalService } from '../state/removal.service';
import { plural } from '../text';
import { EpisodeList } from './episode-list';
import { SeriesGrid } from './series-grid';

/** Histórico: filtros, lista de séries ou de episódios e a barra de remoção. */
@Component({
  selector: 'app-history-view',
  imports: [DatePipe, SeriesGrid, EpisodeList],
  templateUrl: './history-view.html',
})
export class HistoryView {
  protected readonly data = inject(DataStore);
  protected readonly h = inject(HistoryState);
  protected readonly removal = inject(RemovalService);
  protected readonly settings = inject(SettingsService);
  protected readonly plural = plural;
  protected readonly limits = EPISODE_LIMITS;
  protected readonly limitLabel = limitLabel;
  protected readonly staleOptions = [1, 3, 6, 12];
}
