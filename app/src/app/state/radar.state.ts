import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { App as CapApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import {
  RADAR_CONNECT_URL,
  RADAR_DOUBTS_URL,
  parseRadarLink,
  parseSyncLink,
  radarData,
} from '../radar';
import { Radar, RadarStatus } from '../radar-plugin';
import { plural, relativeTime } from '../text';
import { DataStore } from './data.store';
import { NoticeService } from './notice.service';

const USED = 'radar-link-usado';
const USED_SYNC = 'radar-busca-usada';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Ligação com o Radar de Animes: depois de conectado, o que foi visto vai para lá sozinho. */
@Injectable({ providedIn: 'root' })
export class RadarState {
  private readonly data = inject(DataStore);
  private readonly notice = inject(NoticeService);

  readonly status = signal<RadarStatus | null>(null);
  readonly sending = signal(false);
  /** Veio do botão do Radar: busca, envia e volta para lá. */
  readonly fetching = signal(false);
  readonly connected = computed(() => this.status()?.connected === true);
  readonly summary = computed(() => {
    const s = this.status();
    if (!s) return '';
    if (this.sending()) return 'Enviando…';
    if (s.error) return s.error;
    if (!s.connected) return 'Ajusta sua lista (e o MyAnimeList) com o que você assiste, sozinho.';
    if (!s.lastOk) return 'Conectado. O primeiro envio sai em instantes.';
    const news = s.changed ? plural(s.changed, 'anime ajustado', 'animes ajustados') : 'nada novo';
    return `Enviado ${relativeTime(new Date(s.lastOk).toISOString())}, ${news}.`;
  });

  constructor() {
    if (!Capacitor.isNativePlatform()) return;
    void Radar.status()
      .then((s) => this.status.set(s))
      .catch(() => undefined);
    void CapApp.addListener('appUrlOpen', (e) => void this.onLink(e.url));
    void CapApp.getLaunchUrl().then((r) => void this.onLink(r?.url));
    // Voltou para o app: o segundo plano pode ter enviado nesse meio-tempo.
    void CapApp.addListener('resume', () => void this.onResume());
    // Saiu da conta da Crunchyroll: outra conta não pode mexer na mesma lista.
    this.data.on('logout', () => void this.disconnect());
    // A cada histórico novo. O Android não reenvia se nada mudou.
    effect(() => {
      if (!this.connected() || !this.data.loaded()) return;
      const data = radarData(this.data.episodes());
      untracked(() => void this.send(data)); // o andamento do envio não pode disparar outro envio
    });
  }

  private async onResume(): Promise<void> {
    try {
      this.status.set(await Radar.status());
      // Pode estar voltando de resolver as dúvidas no site: confere quantas sobraram.
      if (this.status()?.doubts && this.data.loaded())
        await this.send(radarData(this.data.episodes()));
    } catch {
      // sem plugin: a próxima atualização confere
    }
  }

  private async onLink(url: string | null | undefined): Promise<void> {
    const asked = parseSyncLink(url);
    if (asked !== null) return this.fetchAndReturn(asked);
    const token = parseRadarLink(url);
    // O Android entrega o mesmo link de novo ao reabrir o app, mesmo dias depois: cada um vale uma vez.
    if (token === null || localStorage.getItem(USED) === token) return;
    localStorage.setItem(USED, token);
    try {
      this.status.set(await Radar.connect({ token }));
      void Browser.close().catch(() => undefined);
      this.notice.show('Isekanto conectado.');
    } catch {
      this.notice.show('Não consegui conectar ao Isekanto. Tente de novo.');
    }
  }

  /** O botão "Buscar da Crunchyroll" do Radar. Se algo falhar, fica no app, que mostra o motivo. */
  private async fetchAndReturn(asked: number): Promise<void> {
    if (this.fetching() || localStorage.getItem(USED_SYNC) === String(asked)) return;
    localStorage.setItem(USED_SYNC, String(asked));
    this.fetching.set(true);
    try {
      this.status.set(await Radar.status());
      if (!this.connected() || !this.data.loggedIn()) {
        this.notice.show(
          this.connected()
            ? 'Entre na Crunchyroll para buscar.'
            : 'Conecte o app ao Isekanto primeiro.',
        );
        return;
      }
      // O app pode ter acabado de abrir e já estar buscando.
      await this.idle(() => this.data.loading());
      if (this.data.lastRefreshAt < asked) await this.data.refresh();
      if (this.data.lastRefreshAt < asked) return; // o erro da Crunchyroll já está na tela
      await this.idle(() => this.sending());
      await this.sendNow();
      const s = this.status();
      if (!s?.connected || s.error) {
        this.notice.show('Não consegui enviar ao Isekanto. Tente de novo.');
        return;
      }
      await Radar.goBack();
    } catch {
      this.notice.show('Não consegui enviar ao Isekanto. Tente de novo.');
    } finally {
      this.fetching.set(false);
    }
  }

  private async idle(busy: () => boolean): Promise<void> {
    for (let i = 0; i < 300 && busy(); i++) await sleep(200);
  }

  private async send(data: string | null, force = false): Promise<void> {
    if (data === null || this.sending()) return;
    this.sending.set(true);
    try {
      this.status.set(await Radar.send({ data, force }));
    } catch {
      // sem plugin ou app fechando: o segundo plano envia depois
    } finally {
      this.sending.set(false);
    }
  }
  sendNow(): Promise<void> {
    return this.send(radarData(this.data.episodes()), true);
  }

  async open(url: string): Promise<void> {
    try {
      await Browser.open({ url });
    } catch {
      this.notice.show('Não consegui abrir o Isekanto no navegador.');
    }
  }
  connect(): Promise<void> {
    return this.open(RADAR_CONNECT_URL);
  }
  openDoubts(): Promise<void> {
    return this.open(RADAR_DOUBTS_URL);
  }
  async disconnect(): Promise<void> {
    try {
      this.status.set(await Radar.disconnect());
    } catch {
      this.notice.show('Não consegui desconectar. Tente de novo.');
    }
  }
}
