import { Component, ElementRef, effect, inject, viewChild } from '@angular/core';
import { DialogFocus } from '../dialog-focus';
import { SLIDE_H, SLIDE_W } from '../recap-slides';
import { RecapState } from '../state/recap.state';

/** A entrada de cada tela e o deslizar do mural terminam dentro deste tempo (s). */
const ANIMATION_S = 6;

/** O recap do ano em tela cheia: uma tela por vez, com compartilhar. */
@Component({
  selector: 'app-recap-view',
  imports: [DialogFocus],
  templateUrl: './recap-view.html',
  host: { '(document:keydown)': 'onKey($event)' },
})
export class RecapView {
  protected readonly r = inject(RecapState);
  protected readonly width = SLIDE_W;
  protected readonly height = SLIDE_H;
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');

  constructor() {
    effect((onCleanup) => {
      const slide = this.r.current();
      const ctx = this.canvas()?.nativeElement.getContext('2d');
      if (!slide || !ctx) return;
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (still) return slide.draw(ctx, Infinity, this.r.coverOf);
      const start = performance.now();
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

  protected onKey(e: KeyboardEvent): void {
    if (this.r.slides().length === 0) return;
    if (e.key === 'ArrowRight') this.r.go(1);
    else if (e.key === 'ArrowLeft') this.r.go(-1);
    else if (e.key === 'Escape') this.r.close();
  }
}
