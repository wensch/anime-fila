import { Injectable, effect, signal } from '@angular/core';

/** Aviso curto na parte de baixo da tela; some sozinho depois de alguns segundos. */
@Injectable({ providedIn: 'root' })
export class NoticeService {
  readonly text = signal<string | null>(null);

  constructor() {
    effect((onCleanup) => {
      if (this.text() === null) return;
      const t = setTimeout(() => this.text.set(null), 8000);
      onCleanup(() => clearTimeout(t));
    });
  }

  show(message: string): void {
    this.text.set(message);
  }

  clear(): void {
    this.text.set(null);
  }
}
