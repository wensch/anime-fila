import { Component, ElementRef, computed, effect, inject, viewChild } from '@angular/core';
import { DialogFocus } from '../dialog-focus';
import { COVER_FROM_LOADING_S, drawLoading, SLIDE_H, SLIDE_W } from '../recap-slides';
import { RecapState } from '../state/recap.state';

/** A entrada de cada tela e o deslizar do mural terminam dentro deste tempo (s). */
const ANIMATION_S = 6;

/** O recap do ano em tela cheia: uma tela por vez, com compartilhar. */
@Component({
  selector: 'app-recap-view',
  imports: [DialogFocus],
  templateUrl: './recap-view.html',
  host: {
    '(document:keydown)': 'onKey($event)',
    '(document:visibilitychange)': 'onVisibility()',
  },
})
export class RecapView {
  protected readonly r = inject(RecapState);
  protected readonly videoPercent = computed(() => Math.round((this.r.video() ?? 0) * 100));
  protected readonly width = SLIDE_W;
  protected readonly height = SLIDE_H;
  protected readonly player = viewChild<ElementRef<HTMLVideoElement>>('player');
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');

  constructor() {
    effect((onCleanup) => {
      const slide = this.r.current();
      const ctx = this.canvas()?.nativeElement.getContext('2d');
      if (!ctx) return;
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!slide) return this.animateLoading(ctx, still, onCleanup);
      if (still) return slide.draw(ctx, Infinity, this.r.coverOf);
      const start = performance.now() - (this.r.fromLoading ? COVER_FROM_LOADING_S * 1000 : 0);
      let frame = 0;
      const tick = (now: number) => {
        const t = Math.max(0, now - start) / 1000;
        slide.draw(ctx, t, this.r.coverOf);
        if (t < ANIMATION_S) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      onCleanup(() => cancelAnimationFrame(frame));
    });
  }

  /** A espera: lê o andamento a cada quadro e persegue o nível real, sem saltos. */
  private animateLoading(
    ctx: CanvasRenderingContext2D,
    still: boolean,
    onCleanup: (fn: () => void) => void,
  ): void {
    const start = performance.now();
    let last = start;
    let level = 0;
    let frame = 0;
    const tick = (now: number) => {
      const target = this.r.progress();
      const dt = Math.max(0, now - last) / 1000;
      last = now;
      level = still ? target : target - (target - level) * Math.exp(-dt * 7);
      drawLoading(ctx, still ? 0 : Math.max(0, now - start) / 1000, {
        year: this.r.year,
        progress: level > 0.995 ? 1 : level,
        stage: this.r.stage(),
        count: this.r.count(),
        covers: this.r.waitCovers,
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    onCleanup(() => cancelAnimationFrame(frame));
  }

  /** Saiu do app com a prévia tocando: a música não continua por trás. */
  protected onVisibility(): void {
    if (document.hidden) this.player()?.nativeElement.pause();
  }

  protected onKey(e: KeyboardEvent): void {
    if (!this.r.active()) return;
    if (this.r.previewing()) {
      if (e.key === 'Escape') this.r.closePreview();
      return;
    }
    if (e.key === 'ArrowRight') this.r.go(1);
    else if (e.key === 'ArrowLeft') this.r.go(-1);
    else if (e.key === 'Escape') this.r.close();
  }
}
