import { Injectable, inject, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { DiagnosticsService } from '../diagnostics.service';
import { slimForStorage } from '../history';
import { Move, parseMoved } from '../move';
import { DataStore } from './data.store';

const DONE = 'crunchysync.mudanca';

/** Mudança para o app de nome novo: leva o histórico guardado e ajuda a tirar o antigo. */
@Injectable({ providedIn: 'root' })
export class MoveState {
  private readonly data = inject(DataStore);
  private readonly diag = inject(DiagnosticsService);

  /** Este é o app novo e o antigo ainda está instalado. */
  readonly oldInstalled = signal(false);
  /** O histórico do antigo já está aqui. */
  readonly moved = signal(localStorage.getItem(DONE) !== null);

  constructor() {
    if (!Capacitor.isNativePlatform()) return;
    void this.start();
  }

  private async start(): Promise<void> {
    try {
      const s = await Move.status();
      if (s.isOld) {
        this.data.on('refreshed', () => void this.keepCopy());
        this.data.on('logout', () => void Move.save({}).catch(() => undefined));
        await this.keepCopy();
        return;
      }
      await this.check(s.oldInstalled);
      // Voltou para o app: pode ter acabado de desinstalar o antigo.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        void Move.status()
          .then((now) => this.check(now.oldInstalled))
          .catch(() => undefined);
      });
    } catch (e) {
      this.diag.log(`mudança: falhou (${(e as Error).message})`);
    }
  }

  uninstallOld(): void {
    void Move.uninstallOld().catch(() => undefined);
  }

  private async check(oldInstalled: boolean): Promise<void> {
    if (oldInstalled && !this.moved()) await this.bring();
    this.oldInstalled.set(oldInstalled);
  }

  private async bring(): Promise<void> {
    const old = parseMoved((await Move.read()).data);
    if (!old || !this.data.adopt(old)) return;
    localStorage.setItem(DONE, '1');
    this.moved.set(true);
    this.diag.log(`mudança: ${old.episodes.length} episódios vieram do app antigo`);
  }

  private async keepCopy(): Promise<void> {
    const owner = this.data.settings.historyOwner();
    const episodes = this.data.episodes();
    if (!owner || episodes.length === 0) return;
    await Move.save({ data: JSON.stringify({ owner, episodes: slimForStorage(episodes) }) }).catch(
      (e: Error) => this.diag.log(`mudança: cópia não guardada (${e.message})`),
    );
  }
}
