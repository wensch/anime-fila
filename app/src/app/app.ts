import { Component, inject, signal } from '@angular/core';
import { UpdateService } from './update.service';
import { DataStore } from './state/data.store';
import { HistoryState } from './state/history.state';
import { MoveState } from './state/move.state';
import { NavService } from './state/nav.service';
import { NoticeService } from './state/notice.service';
import { RadarState } from './state/radar.state';
import { RecapState } from './state/recap.state';
import { RemovalService } from './state/removal.service';
import { WidgetSync } from './state/widget-sync.service';
import { DiagnosticsPanel } from './ui/diagnostics-panel';
import { HistoryToolbar } from './ui/history-toolbar';
import { HistoryView } from './ui/history-view';
import { NowView } from './ui/now-view';
import { ProfileDialog } from './ui/profile-dialog';
import { RecapView } from './ui/recap-view';
import { RemoveDialog } from './ui/remove-dialog';
import { SeasonView } from './ui/season-view';
import { UpdateDialog } from './ui/update-dialog';

/**
 * A casca do app: cabeçalho, menu, login, as três telas (Agora, Temporada, Histórico) e os avisos.
 * O estado vive em `state/` e cada tela em `ui/`.
 */
@Component({
  selector: 'app-root',
  imports: [
    DiagnosticsPanel,
    HistoryToolbar,
    HistoryView,
    NowView,
    ProfileDialog,
    RecapView,
    RemoveDialog,
    SeasonView,
    UpdateDialog,
  ],
  templateUrl: './app.html',
})
export class App {
  protected readonly data = inject(DataStore);
  protected readonly nav = inject(NavService);
  protected readonly notice = inject(NoticeService);
  protected readonly update = inject(UpdateService);
  protected readonly history = inject(HistoryState);
  protected readonly removal = inject(RemovalService);
  protected readonly radar = inject(RadarState);
  protected readonly recap = inject(RecapState);
  // Só precisa existir: envia a lista aos widgets da tela inicial sempre que ela muda.
  private readonly widgets = inject(WidgetSync);
  // Só precisa existir: no app antigo, deixa o histórico pronto para o de nome novo.
  private readonly move = inject(MoveState);

  protected readonly skeletons = [1, 2, 3, 4, 5, 6];
  /** Rolou o bastante para mostrar o botão "voltar ao topo". */
  protected readonly scrolled = signal(false);

  constructor() {
    let ticking = false;
    window.addEventListener(
      'scroll',
      () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => {
          this.scrolled.set(window.scrollY > window.innerHeight * 1.5);
          ticking = false;
        });
      },
      { passive: true },
    );
    void this.update.check(); // Ao voltar ao app (vindo de outro), confere de novo se há versão nova.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      void this.update.checkIfDue();
      this.refreshIfStale();
    });
  }

  protected async doLogout(): Promise<void> {
    this.nav.menuOpen.set(false);
    await this.data.logout();
  }

  protected openProfiles(): void {
    this.nav.menuOpen.set(false);
    if (!this.removal.removing() && !this.removal.scanning()) void this.data.openProfiles();
  }

  protected openRecap(): void {
    this.nav.menuOpen.set(false);
    void this.recap.open();
  }

  protected scrollToTop(): void {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  }

  /**
   * Ao voltar para o app (por exemplo, depois de assistir na Crunchyroll), atualiza sozinho se a
   * lista tem mais de 3 minutos; não mexe se você está no meio de uma seleção ou remoção.
   */
  private refreshIfStale(): void {
    const idle =
      !this.data.loading() &&
      !this.recap.active() &&
      !this.removal.removing() &&
      !this.removal.scanning() &&
      !this.removal.pending() &&
      !this.history.selectMode() &&
      this.history.selected().size === 0;
    if (this.data.loggedIn() && idle && Date.now() - this.data.lastRefreshAt > 3 * 60_000) {
      void this.data.refresh();
    }
  }
}
