import { Injectable, effect, inject, signal } from '@angular/core';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { parseSeriesLink } from '../widget';
import { UpdateService } from '../update.service';
import { BackState, backAction } from '../navigation';
import { DataStore } from './data.store';
import { HistoryState } from './history.state';
import { RecapState } from './recap.state';
import { RemovalService } from './removal.service';
import { HistoryMode, Tab } from './tabs';

type ScrollKey = Tab | 'drill';

/** Em que tela a pessoa está e como ela vai e volta (abas, série aberta, botão Voltar do Android). */
@Injectable({ providedIn: 'root' })
export class NavService {
  private readonly data = inject(DataStore);
  private readonly history = inject(HistoryState);
  private readonly removal = inject(RemovalService);
  private readonly update = inject(UpdateService);
  private readonly recap = inject(RecapState);

  readonly tab = signal<Tab>('now');
  readonly menuOpen = signal(false);
  readonly showDiag = signal(false);
  /** Posição de rolagem de cada tela, para voltar exatamente onde estava. */
  private readonly scrollPos: Record<ScrollKey, number> = {
    now: 0,
    season: 0,
    history: 0,
    drill: 0,
  };
  /** Série pedida por toque num widget; abre quando o histórico estiver carregado. */
  private readonly pendingSeries = signal<string | null>(null);

  constructor() {
    this.data.on('logout', () => {
      this.tab.set('now');
      this.menuOpen.set(false);
    });
    // Sessão expirada: fecha o Diagnóstico para o aviso e o botão Entrar ficarem à vista.
    this.data.on('expired', () => this.showDiag.set(false));

    // Botão Voltar do Android (e evento equivalente para testes/navegador).
    if (Capacitor.isNativePlatform()) void CapApp.addListener('backButton', () => this.onBack());
    document.addEventListener('crunchysync:back', () => this.onBack());

    // Toque num widget: crunchysync://series/<id> abre os episódios da série.
    if (Capacitor.isNativePlatform()) {
      void CapApp.addListener('appUrlOpen', (e) => this.onLink(e.url));
      void CapApp.getLaunchUrl().then((r) => this.onLink(r?.url));
    }
    document.addEventListener('crunchysync:link', (e) => this.onLink((e as CustomEvent).detail));
    effect(() => {
      const id = this.pendingSeries();
      if (id === null || !this.data.loaded()) return;
      this.pendingSeries.set(null);
      const s = this.data.allSeries().find((x) => x.seriesId === id);
      if (s) {
        this.menuOpen.set(false);
        this.showSeriesEpisodes(s.seriesId, s.title);
      }
    });
  }

  private onLink(url: string | null | undefined): void {
    const id = parseSeriesLink(url);
    if (id !== null) this.pendingSeries.set(id);
  }

  setTab(t: Tab): void {
    if (t === this.tab()) {
      // Tocar de novo em Histórico com uma série aberta volta à lista de séries.
      if (this.history.drillTitle() !== null) this.leaveDrill('history');
      return;
    }
    if (this.history.drillTitle() !== null) return this.leaveDrill(t);
    this.scrollPos[this.tab()] = window.scrollY;
    this.history.filtersOpen.set(false);
    this.tab.set(t);
    this.restoreScroll(this.scrollPos[t]);
  }

  /** Troca entre séries e episódios dentro do Histórico. */
  setHistoryMode(mode: HistoryMode): void {
    if (this.history.drillTitle() !== null) {
      if (mode === 'series') this.leaveDrill('history');
      return;
    }
    this.history.switchMode(mode);
    this.restoreScroll(0);
  }

  /** Abre o Histórico já filtrado pela série, com a faixa "← Voltar" para sair. */
  showSeriesEpisodes(seriesId: string, title: string): void {
    this.scrollPos[this.tab()] = window.scrollY;
    this.history.openDrill(seriesId, title, this.tab());
    this.scrollPos.drill = 0;
    this.tab.set('history');
    this.restoreScroll(0);
  }

  /** Sai da série aberta para a tela de onde ela veio (ou para a pedida), desfazendo o filtro. */
  leaveDrill(to?: Tab): void {
    const drilling = this.history.drillTitle() !== null;
    const target = to ?? (drilling ? this.history.drillOrigin() : 'history');
    if (drilling) this.history.closeDrill();
    this.history.filtersOpen.set(false);
    this.scrollPos.drill = window.scrollY;
    this.tab.set(target);
    this.restoreScroll(this.scrollPos[target]);
  }

  openDiagnostics(): void {
    this.menuOpen.set(false);
    this.showDiag.set(true);
    window.scrollTo({ top: 0 });
  }

  /** Rola depois que a tela nova for desenhada (senão a página ainda está curta demais). */
  private restoreScroll(y: number): void {
    requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo({ top: y })));
  }

  /** Decide o que o Voltar faz (ver navigation.ts) e aplica. */
  private onBack(): void {
    const inHistory = this.tab() === 'history';
    const state: BackState = {
      updateOpen: this.update.available() !== null,
      updateBusy: this.update.progress() !== null,
      recapOpen: this.recap.active(),
      profilesOpen: this.data.profileChoices() !== null,
      scanning: this.removal.scanning(),
      removing: this.removal.removing(),
      pendingOpen: this.removal.pending() !== null,
      menuOpen: this.menuOpen(),
      diagOpen: this.showDiag(),
      filtersOpen: this.history.filtersOpen(),
      selectMode: inHistory && this.history.mode() === 'series' && this.history.selectMode(),
      episodesSelected:
        inHistory && this.history.mode() === 'episodes' ? this.history.selected().size : 0,
      drilling: this.history.drillTitle() !== null,
      tab: this.tab(),
    };
    switch (backAction(state)) {
      case 'closeUpdate':
        return this.update.dismiss();
      case 'closeRecap':
        return this.recap.previewing() ? this.recap.closePreview() : this.recap.close();
      case 'closeProfiles':
        return this.data.closeProfiles();
      case 'closePending':
        return this.removal.closePending();
      case 'closeMenu':
        return this.menuOpen.set(false);
      case 'closeDiag':
        return this.showDiag.set(false);
      case 'closeFilters':
        return this.history.filtersOpen.set(false);
      case 'exitSelectMode':
        return this.history.toggleSelectMode();
      case 'clearEpisodeSelection':
        return this.history.clearSelection();
      case 'leaveDrill':
        return this.leaveDrill();
      case 'toNow':
        return this.setTab('now');
      case 'exit':
        if (Capacitor.isNativePlatform()) void CapApp.exitApp();
        return;
      default:
        return; // 'consume': há uma operação em andamento
    }
  }
}
