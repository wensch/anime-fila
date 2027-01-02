import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { DiagnosticsService } from '../diagnostics.service';
import { HomeWidget } from '../home-widget';
import { SettingsService } from '../settings.service';
import {
  CAROUSEL_CARD,
  HERO_RAIL_CARD,
  HERO_SHAPE,
  LIST_THUMB,
  WIDGET_SIZES,
  WIDGET_SIZE_LABEL,
  WIDGET_STYLES,
  WIDGET_STYLE_LABEL,
  WidgetSize,
  WidgetStyle,
  WidgetSyncConfig,
  describeSync,
  toWidgetPayload,
  widgetCount,
} from '../widget';
import { DataStore } from './data.store';

/** Widgets da tela inicial: aparência, envio da lista ao Android e atualização em segundo plano. */
@Injectable({ providedIn: 'root' })
export class WidgetSync {
  private readonly data = inject(DataStore);
  private readonly diag = inject(DiagnosticsService);
  private readonly settings = inject(SettingsService);

  readonly styles = WIDGET_STYLES;
  readonly sizes = WIDGET_SIZES;
  readonly styleLabel = WIDGET_STYLE_LABEL;
  readonly sizeLabel = WIDGET_SIZE_LABEL;
  readonly configOpen = signal(false);
  readonly syncing = signal(false);
  /** Falta liberar o app da economia de bateria (só aparece quando o Android confirma que falta). */
  readonly needsBattery = signal(false);

  readonly carouselCard = computed(() => CAROUSEL_CARD[this.settings.widgetSize()]);
  readonly listThumb = computed(() => LIST_THUMB[this.settings.widgetSize()]);
  readonly heroShape = computed(() => HERO_SHAPE[this.settings.widgetSize()]);
  readonly heroRailCard = computed(() => HERO_RAIL_CARD[this.settings.widgetSize()]);
  /** A fila "Continuar assistindo" no estilo e tamanho escolhidos para o widget. */
  readonly items = computed(() =>
    this.data
      .queueItems()
      .slice(0, widgetCount(this.settings.widgetStyle(), this.settings.widgetSize())),
  );
  /** O que vai para os widgets da tela inicial (mesma ordem do "Continuar assistindo"). */
  private readonly payload = computed(() => toWidgetPayload(this.data.queueItems()));
  private lastKey = '';

  constructor() {
    if (Capacitor.isNativePlatform()) {
      void this.checkBattery();
      void CapApp.addListener('resume', () => void this.checkBattery());
    }
    // Manda a lista sempre que ela muda; esvazia ao sair da conta.
    effect(() => {
      if (!Capacitor.isNativePlatform()) return;
      if (!this.data.loggedIn()) {
        if (this.lastKey !== 'cleared') {
          this.lastKey = 'cleared';
          void HomeWidget.clear().catch(() => (this.lastKey = ''));
        }
        return;
      }
      if (!this.data.loaded()) return;
      const items = this.payload();
      const cfg = this.settings.config();
      const config: WidgetSyncConfig = {
        baseUrl: cfg.baseUrl,
        basicAuth: cfg.basicAuth,
        historyPath: cfg.historyPath,
        watchlistPath: cfg.watchlistPath,
        seasonsPath: cfg.seasonsPath,
        episodesPath: cfg.episodesPath,
        locale: cfg.locale,
        accountId: this.settings.session()?.accountId ?? null,
        deviceId: this.settings.deviceId,
        profileId: this.settings.profile()?.id ?? null,
      };
      const key = JSON.stringify([items, config]);
      if (key === this.lastKey) return;
      this.lastKey = key;
      // `config` deixa o Android atualizar os widgets sozinho, sem o app aberto.
      void HomeWidget.update({ items, config, next: this.data.nextStates() })
        .then(() => HomeWidget.syncStatus())
        .then((st) => this.diag.log(`widgets: ${describeSync(st)}`))
        .catch(() => (this.lastKey = ''));
    });
  }

  private async checkBattery(): Promise<void> {
    try {
      this.needsBattery.set((await HomeWidget.syncStatus()).allowed === false);
    } catch {
      // sem o plugin não há o que pedir
    }
  }

  async allowBackground(): Promise<void> {
    try {
      await HomeWidget.allowBackground();
    } catch {
      this.diag.log('widgets: o Android não abriu a permissão de bateria');
    }
  }

  setStyle(v: WidgetStyle): void {
    this.settings.setWidgetStyle(v);
  }

  setSize(v: WidgetSize): void {
    this.settings.setWidgetSize(v);
  }

  /** Roda a atualização em segundo plano dos widgets agora e registra o resultado no Diagnóstico. */
  async syncNow(): Promise<void> {
    if (this.syncing()) return;
    if (!Capacitor.isNativePlatform()) {
      this.diag.log('widgets: a atualização em segundo plano só existe no aplicativo instalado');
      return;
    }
    this.syncing.set(true);
    try {
      this.diag.log(`widgets: ${describeSync(await HomeWidget.syncNow())}`);
    } catch (e) {
      this.diag.log(`widgets: falhou (${(e as Error).message})`);
    } finally {
      this.syncing.set(false);
    }
  }
}
