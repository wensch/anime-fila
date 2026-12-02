import { DatePipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { monthLabel } from '../months';
import { AnimesState } from '../state/animes.state';
import { DataStore } from '../state/data.store';
import { NavService } from '../state/nav.service';

/** Temporada: os animes que você acompanha em cada temporada ou mês, com exportação em PDF. */
@Component({
  selector: 'app-season-view',
  imports: [DatePipe],
  templateUrl: './season-view.html',
})
export class SeasonView {
  protected readonly a = inject(AnimesState);
  protected readonly data = inject(DataStore);
  protected readonly nav = inject(NavService);
  protected readonly monthLabel = monthLabel;
}
