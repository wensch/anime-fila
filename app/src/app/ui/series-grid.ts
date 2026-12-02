import { DatePipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { DataStore } from '../state/data.store';
import { HistoryState } from '../state/history.state';
import { NavService } from '../state/nav.service';
import { RemovalService } from '../state/removal.service';
import { plural, relativeTime } from '../text';

/** Grade de séries do histórico: tocar abre os episódios; segurar começa a seleção. */
@Component({
  selector: 'app-series-grid',
  imports: [DatePipe],
  templateUrl: './series-grid.html',
})
export class SeriesGrid {
  protected readonly data = inject(DataStore);
  protected readonly h = inject(HistoryState);
  protected readonly nav = inject(NavService);
  protected readonly removal = inject(RemovalService);
  protected readonly plural = plural;
  protected readonly relative = (iso: string | null) => relativeTime(iso);

  private pressTimer: ReturnType<typeof setTimeout> | null = null;
  private pressOrigin: { x: number; y: number } | null = null;
  private longPressed = false;
  private suppressClickUntil = 0;

  // ---- pressionar e segurar uma capa para começar a selecionar ----

  protected pressStart(ev: PointerEvent, seriesId: string): void {
    if (this.h.selectMode()) return;
    this.pressOrigin = { x: ev.clientX, y: ev.clientY };
    this.pressTimer = setTimeout(() => {
      this.pressTimer = null;
      this.longPressed = true;
      this.h.selectMode.set(true);
      this.h.selectedSeries.set(new Set([seriesId]));
      try {
        navigator.vibrate?.(30);
      } catch {
        /* sem vibração */
      }
    }, 500);
  }

  protected pressMove(ev: PointerEvent): void {
    if (!this.pressTimer || !this.pressOrigin) return;
    if (Math.hypot(ev.clientX - this.pressOrigin.x, ev.clientY - this.pressOrigin.y) > 10) {
      this.pressCancel();
    }
  }

  protected pressCancel(): void {
    if (this.pressTimer) clearTimeout(this.pressTimer);
    this.pressTimer = null;
    if (this.longPressed) {
      // o clique que encerra o "segurar" não pode desmarcar a série recém-marcada
      this.longPressed = false;
      this.suppressClickUntil = Date.now() + 250;
    }
  }

  /** Toque no card: em modo seleção marca/desmarca; fora dele abre os episódios da série. */
  protected cardClick(seriesId: string, title: string): void {
    if (Date.now() < this.suppressClickUntil) return;
    if (this.h.selectMode()) this.h.toggleSeries(seriesId);
    else this.nav.showSeriesEpisodes(seriesId, title);
  }
}
