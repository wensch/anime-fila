import { Injectable, computed, inject, signal } from '@angular/core';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { keyOf } from '../cover-cache';
import { CoverCacheService } from '../cover-cache.service';
import { DiagnosticsService } from '../diagnostics.service';
import { FULL_SCAN_LIMIT } from '../endpoints';
import { buildRecap, Recap } from '../recap';
import { CoverOf, MURAL_COVERS, recapSlides, Slide, SLIDE_H, SLIDE_W } from '../recap-slides';
import { MUSIC_URL } from '../recap-music';
import { base64Chunks, encodeRecapVideo, VideoUnsupportedError } from '../recap-video';
import { ShareImages } from '../share-images';
import { recapYear } from '../year-text';
import { DataStore } from './data.store';
import { NoticeService } from './notice.service';

const DIR = 'recap';
/** As capas que não chegarem nesse tempo viram o nome do anime. */
const COVERS_TIMEOUT_MS = 15_000;
/** Capas na fila da tela de espera. */
const WAIT_COVERS = 12;
/** Tempo para o ano terminar de encher. */
const FILL_MS = 700;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * O recap do ano, montado no aparelho com o histórico da própria pessoa. Não precisa de conta no
 * Isekanto e nada sai do celular até ela tocar em Compartilhar.
 */
@Injectable({ providedIn: 'root' })
export class RecapState {
  private readonly data = inject(DataStore);
  private readonly covers = inject(CoverCacheService);
  private readonly notice = inject(NoticeService);
  private readonly diag = inject(DiagnosticsService);

  readonly year = recapYear();
  /** Dezembro e janeiro: o convite fica em destaque na tela Agora. */
  readonly inSeason = [11, 0].includes(new Date().getMonth());
  readonly preparing = signal(false);
  /** O que a tela de espera mostra: a etapa, o número que cresce e quanto já foi (0..1). */
  readonly stage = signal('');
  readonly count = signal('');
  readonly progress = signal(0);
  /** Capas que já dá para mostrar enquanto espera (muda por dentro; a tela lê a cada quadro). */
  waitCovers: CanvasImageSource[] = [];
  /** O recap acabou de sair da espera: a capa continua dela, sem repetir a entrada. */
  fromLoading = false;
  readonly sharing = signal(false);
  /** Andamento do vídeo (0..1); null = nenhum sendo montado. */
  readonly video = signal<number | null>(null);
  /** O vídeo pronto, para a prévia; fica guardado até fechar o recap. */
  readonly videoUrl = signal<string | null>(null);
  readonly previewing = signal(false);
  /** Sobe a cada vídeo pedido ou cancelado: um que foi cancelado não volta se outro começar. */
  private videoJob = 0;
  readonly slides = signal<Slide[]>([]);
  readonly index = signal(0);
  readonly current = computed<Slide | null>(() => this.slides()[this.index()] ?? null);

  readonly active = computed(() => this.preparing() || this.slides().length > 0);

  private images = new Map<string, CanvasImageSource>();
  readonly coverOf: CoverOf = (id) => this.images.get(id) ?? null;
  /** Sobe ao fechar: o preparo que ainda estiver rodando não reabre a tela. */
  private run = 0;
  /** A Crunchyroll pode ter mais histórico do que entregou na busca completa desta sessão. */
  private capped: boolean | null = null;

  constructor() {
    const reset = () => {
      this.capped = null;
      this.close();
    };
    this.data.on('logout', reset);
    this.data.on('expired', reset);
  }

  async open(): Promise<void> {
    if (this.preparing()) return;
    const run = ++this.run;
    this.stage.set('Abrindo o seu histórico');
    this.count.set('');
    this.progress.set(0);
    this.waitCovers = [];
    await this.loadFonts(); // a própria espera já usa as fontes do recap
    if (run !== this.run) return;
    this.preparing.set(true);
    void this.loadWaitCovers(run);
    try {
      // Uma busca que já estava rodando pode ser a curta ("Carregar até"): espera e faz a completa.
      while (this.data.loading()) await sleep(150);
      if (run !== this.run) return;
      if (this.capped === null)
        this.capped = await this.data.refresh(FULL_SCAN_LIMIT, (n) => {
          if (run !== this.run) return;
          this.stage.set('Lendo o seu histórico');
          this.count.set(`${n.toLocaleString('pt-BR')} ${n === 1 ? 'episódio' : 'episódios'}`);
          // O total só se sabe no fim: enche rápido no começo e cada vez mais devagar.
          this.progress.set(0.65 * (1 - Math.exp(-n / 600)));
        });
      if (run !== this.run) return;
      const offline = this.capped === null;
      this.stage.set('Descobrindo os gêneros');
      this.count.set('');
      this.progress.set(0.7);
      await Promise.race([this.data.catalogReady, sleep(COVERS_TIMEOUT_MS)]);
      const recap = buildRecap(
        this.data.episodes(),
        this.data.seriesMeta(),
        this.data.covers(),
        this.year,
        this.capped ?? true,
      );
      const slides = recapSlides(recap);
      if (run !== this.run) return;
      if (slides.length === 0) {
        this.notice.show(
          offline
            ? 'Não consegui buscar o histórico. Confira a internet e tente de novo.'
            : `Não achei nenhum episódio terminado em ${this.year}.`,
        );
        return;
      }
      await this.loadImages(recap, run);
      if (run !== this.run) return;
      this.progress.set(1);
      await sleep(FILL_MS); // o ano termina de encher antes de virar a capa
      if (run !== this.run) return;
      this.diag.log(
        `recap ${recap.year}: ${recap.series.length} animes, ${recap.episodes} episódios, ${this.images.size} capas, completo: ${recap.partialFrom === null ? 'sim' : 'não'}`,
      );
      if (offline) this.notice.show('Sem conexão: o recap usa o que já estava guardado aqui.');
      this.index.set(0);
      this.fromLoading = true;
      this.slides.set(slides);
    } catch (e) {
      this.diag.log(`recap: falhou (${(e as Error).message})`);
      if (run === this.run) this.notice.show('Não consegui montar o recap. Tente de novo.');
    } finally {
      if (run === this.run) this.preparing.set(false);
    }
  }

  close(): void {
    this.run++;
    this.videoJob++;
    this.video.set(null);
    this.previewing.set(false);
    const url = this.videoUrl();
    if (url) URL.revokeObjectURL(url);
    this.videoUrl.set(null);
    this.preparing.set(false);
    this.slides.set([]);
    this.index.set(0);
    this.images = new Map();
  }

  go(step: 1 | -1): void {
    this.fromLoading = false;
    const last = this.slides().length - 1;
    this.index.update((i) => Math.max(0, Math.min(last, i + step)));
  }

  /** Gera as imagens prontas e abre o "Compartilhar" do Android. */
  async share(which: Slide[]): Promise<void> {
    if (this.sharing() || this.video() !== null || which.length === 0) return;
    this.sharing.set(true);
    try {
      const all = this.slides();
      const names: string[] = [];
      const native = Capacitor.isNativePlatform();
      for (const slide of which) {
        const order = String(all.indexOf(slide) + 1).padStart(2, '0');
        const name = `recap-${this.year}-${order}-${slide.id}.jpg`;
        const url = this.render(slide);
        if (native) {
          await Filesystem.writeFile({
            path: `${DIR}/${name}`,
            data: url.slice(url.indexOf(',') + 1),
            directory: Directory.Cache,
            recursive: true,
          });
        } else {
          this.download(url, name);
        }
        names.push(name);
      }
      if (native) await ShareImages.share({ names });
    } catch (e) {
      this.diag.log(`recap: compartilhar falhou (${(e as Error).message})`);
      this.notice.show('Não consegui compartilhar as imagens. Tente de novo.');
    } finally {
      this.sharing.set(false);
    }
  }

  cancelVideo(): void {
    this.videoJob++;
    this.video.set(null);
  }

  closePreview(): void {
    this.previewing.set(false);
  }

  /** Monta o vídeo do recap no aparelho e abre a prévia. Da segunda vez, só abre a prévia. */
  async makeVideo(): Promise<void> {
    if (this.video() !== null || this.sharing()) return;
    if (this.videoUrl()) return this.previewing.set(true);
    const job = ++this.videoJob;
    const native = Capacitor.isNativePlatform();
    const cancelled = () => job !== this.videoJob;
    this.video.set(0);
    try {
      if (native) await ShareImages.keepScreenOn({ on: true }).catch(() => undefined);
      const start = performance.now();
      const music = await this.loadMusic();
      const bytes = await encodeRecapVideo(this.slides(), this.coverOf, music, {
        onProgress: (p) => !cancelled() && this.video.set(p),
        isCancelled: cancelled,
      });
      if (!bytes || cancelled()) return;
      this.diag.log(
        `recap: vídeo de ${(bytes.length / 1e6).toFixed(1)} MB em ${((performance.now() - start) / 1000).toFixed(0)} s, música: ${music ? 'sim' : 'não'}`,
      );
      if (native) await this.saveVideo(this.videoName, bytes);
      if (cancelled()) return;
      this.videoUrl.set(URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'video/mp4' })));
      this.previewing.set(true);
    } catch (e) {
      this.diag.log(`recap: vídeo falhou (${(e as Error).message})`);
      if (!cancelled())
        this.notice.show(
          e instanceof VideoUnsupportedError
            ? 'Este celular não consegue montar o vídeo. As imagens funcionam.'
            : 'Não consegui montar o vídeo. Tente de novo.',
        );
    } finally {
      if (!cancelled()) this.video.set(null);
      if (native && this.video() === null)
        await ShareImages.keepScreenOn({ on: false }).catch(() => undefined);
    }
  }

  /** Abre o "Compartilhar" do Android com o vídeo da prévia. */
  async shareVideo(): Promise<void> {
    const url = this.videoUrl();
    if (!url || this.sharing()) return;
    if (!Capacitor.isNativePlatform()) return this.download(url, this.videoName);
    this.sharing.set(true);
    try {
      await ShareImages.share({ names: [this.videoName] });
    } catch (e) {
      this.diag.log(`recap: compartilhar o vídeo falhou (${(e as Error).message})`);
      this.notice.show('Não consegui compartilhar o vídeo. Tente de novo.');
    } finally {
      this.sharing.set(false);
    }
  }

  private get videoName(): string {
    return `recap-${this.year}.mp4`;
  }

  /** A trilha vem dentro do app; se não abrir, o vídeo sai mudo em vez de não sair. */
  private async loadMusic(): Promise<Uint8Array | null> {
    try {
      const res = await fetch(MUSIC_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    } catch (e) {
      this.diag.log(`recap: música não abriu (${(e as Error).message})`);
      return null;
    }
  }

  /** Grava em pedaços: um vídeo inteiro de uma vez pesaria demais na ponte com o Android. */
  private async saveVideo(name: string, bytes: Uint8Array): Promise<void> {
    const file = { path: `${DIR}/${name}`, directory: Directory.Cache };
    let first = true;
    for (const data of base64Chunks(bytes)) {
      if (first) await Filesystem.writeFile({ ...file, data, recursive: true });
      else await Filesystem.appendFile({ ...file, data });
      first = false;
    }
  }

  private download(url: string, name: string): void {
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
  }

  private render(slide: Slide): string {
    const canvas = document.createElement('canvas');
    canvas.width = SLIDE_W;
    canvas.height = SLIDE_H;
    slide.draw(canvas.getContext('2d')!, Infinity, this.coverOf);
    return canvas.toDataURL('image/jpeg', 0.92);
  }

  /** O canvas só usa a fonte se ela já estiver carregada. */
  private async loadFonts(): Promise<void> {
    await Promise.all(
      ['400 40px "Recap Display"', '700 40px "Recap Text"', '900 40px "Recap Text"'].map((f) =>
        document.fonts.load(f, 'ãçé0').catch(() => []),
      ),
    );
  }

  /** As capas dos últimos animes vistos, as já salvas no aparelho, para a tela de espera. */
  private async loadWaitCovers(run: number): Promise<void> {
    const local = this.covers.local();
    const ids = this.data.allSeries().map((s) => s.seriesId);
    for (const id of ids.filter((x) => local[keyOf(x)]).slice(0, WAIT_COVERS)) {
      const img = await this.loadImage(id, '').catch(() => null);
      if (run !== this.run) return;
      if (img) this.waitCovers.push(img);
    }
  }

  private async loadImages(recap: Recap, run: number): Promise<void> {
    const images = new Map<string, CanvasImageSource>();
    const queue = recap.series.slice(0, MURAL_COVERS).filter((s) => s.coverUrl);
    const total = queue.length;
    let done = 0;
    const worker = async () => {
      for (let s = queue.shift(); s; s = queue.shift()) {
        const img = await this.loadImage(s.seriesId, s.coverUrl!).catch(() => null);
        if (run !== this.run) return;
        done++;
        this.stage.set('Separando as capas');
        this.count.set(`${done} de ${total}`);
        this.progress.set(0.7 + (0.25 * done) / total);
        if (!img) continue;
        images.set(s.seriesId, img);
        // Primeira vez no app: nenhuma capa estava salva, então a fila vai se formando agora.
        if (this.waitCovers.length < WAIT_COVERS && !this.covers.local()[keyOf(s.seriesId)])
          this.waitCovers.push(img);
      }
    };
    await Promise.race([
      Promise.all(Array.from({ length: 6 }, worker)),
      sleep(COVERS_TIMEOUT_MS).then(() => (queue.length = 0)),
    ]);
    this.images = images;
  }

  /**
   * A capa salva no aparelho; se ainda não há, baixa por fora do WebView. Uma imagem de outro site
   * direto no canvas impediria de exportá-lo.
   */
  private async loadImage(seriesId: string, url: string): Promise<HTMLImageElement> {
    const img = new Image();
    const local = this.covers.local()[keyOf(seriesId)];
    if (local) img.src = local;
    else if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.request({
        url,
        method: 'GET',
        responseType: 'blob',
        connectTimeout: 10_000,
        readTimeout: 15_000,
      });
      if (res.status !== 200 || typeof res.data !== 'string') throw new Error(`HTTP ${res.status}`);
      img.src = `data:image/jpeg;base64,${res.data}`;
    } else {
      img.crossOrigin = 'anonymous';
      img.src = url;
    }
    await img.decode();
    return img;
  }
}
