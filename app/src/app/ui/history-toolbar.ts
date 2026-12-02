import { Component, inject } from '@angular/core';
import { DataStore } from '../state/data.store';
import { HistoryState } from '../state/history.state';
import { NavService } from '../state/nav.service';

/** Parte fixa do Histórico: Séries/Episódios, busca, botão de filtros e a volta da série aberta. */
@Component({
  selector: 'app-history-toolbar',
  templateUrl: './history-toolbar.html',
})
export class HistoryToolbar {
  protected readonly data = inject(DataStore);
  protected readonly h = inject(HistoryState);
  protected readonly nav = inject(NavService);
}
