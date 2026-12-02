import { Injectable, computed, inject, signal } from '@angular/core';
import { CrunchyrollService, SessionExpiredError } from '../crunchyroll.service';
import { FULL_SCAN_LIMIT, MAX_REMOVE_ROUNDS } from '../endpoints';
import { episodesOfSeries } from '../history';
import { Episode } from '../models';
import { plural } from '../text';
import { DataStore } from './data.store';
import { HistoryState } from './history.state';
import { NoticeService } from './notice.service';

/** O que será removido (já com os episódios exatos) e aguarda confirmação. */
export interface Pending {
  kind: 'series' | 'episodes';
  episodes: Episode[];
  seriesCount: number;
  /** Episódios que existem no histórico mas não estavam na lista carregada. */
  extra: number;
  /** Séries alvo (remoção de séries). */
  seriesIds: string[];
  /** O histórico pode ter mais episódios antigos além da janela que a API entrega. */
  capped: boolean;
  /** Episódios da série no catálogo que o histórico não lista (mais antigos que a janela). */
  catalogIds: string[];
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Remover séries ou episódios do histórico: conferência, confirmação, progresso e resultado. */
@Injectable({ providedIn: 'root' })
export class RemovalService {
  private readonly cr = inject(CrunchyrollService);
  private readonly data = inject(DataStore);
  private readonly history = inject(HistoryState);
  private readonly notice = inject(NoticeService);

  readonly pending = signal<Pending | null>(null);
  readonly removing = signal(false);
  /** Conferindo o histórico completo antes de mostrar a confirmação de remoção de séries. */
  readonly scanning = signal(false);
  readonly progress = signal<{ done: number; total: number } | null>(null);
  readonly cancelRequested = signal(false);
  /** Texto mostrado na remoção entre uma rodada e outra. */
  readonly phase = signal('Removendo…');

  readonly pendingText = computed(() => {
    const p = this.pending();
    if (!p) return '';
    const n = p.episodes.length;
    const what = plural(n, 'episódio', 'episódios');
    const verb = n === 1 ? 'será apagado' : 'serão apagados';
    const name = p.kind === 'series' && p.seriesCount === 1 ? p.episodes[0]?.seriesTitle : null;
    let text =
      p.kind === 'series'
        ? `${name ? `"${name}": ` : ''}${what} de ${plural(p.seriesCount, 'série', 'séries')} ${verb} do histórico.`
        : `${what} ${verb} do histórico.`;
    if (p.extra > 0) text += ` Inclui ${p.extra} que não estavam na lista carregada.`;
    if (p.catalogIds.length > 0) {
      text += ` A Crunchyroll mostra só os episódios mais recentes do histórico; por isso o app também limpa pelo catálogo até ${plural(p.catalogIds.length, 'episódio mais antigo', 'episódios mais antigos')} dessas séries.`;
    } else if (p.capped) {
      text += ' Se houver mais antigos, o app repete a remoção até acabar.';
    }
    return text;
  });

  /** Confere o histórico COMPLETO e monta a lista exata de episódios das séries a remover. */
  async startSeriesRemoval(seriesIds: string[]): Promise<void> {
    if (seriesIds.length === 0 || this.scanning()) return;
    this.scanning.set(true);
    this.data.error.set(null);
    try {
      const { episodes: all, capped } = await this.cr.scanHistory(FULL_SCAN_LIMIT);
      const episodes = episodesOfSeries(all, seriesIds);
      // Se a API não entregou o histórico inteiro, os episódios mais antigos das séries podem
      // estar fora da lista: pega os IDs pelo catálogo para apagá-los também.
      let catalogIds: string[] = [];
      if (capped) {
        const known = new Set(episodes.map((e) => e.episodeId));
        const fromCatalog: string[] = [];
        for (const id of seriesIds) fromCatalog.push(...(await this.cr.getCatalogEpisodeIds(id)));
        catalogIds = [...new Set(fromCatalog)].filter((id) => !known.has(id));
      }
      if (episodes.length === 0 && catalogIds.length === 0) {
        this.notice.show('Nada a remover: essas séries já não estão no histórico.');
        return;
      }
      const loaded = new Set(this.data.episodes().map((e) => e.episodeId));
      const extra = episodes.filter((e) => !loaded.has(e.episodeId)).length;
      this.pending.set({
        kind: 'series',
        episodes,
        seriesCount: seriesIds.length,
        extra,
        seriesIds: [...seriesIds],
        capped,
        catalogIds,
      });
    } catch (e) {
      this.data.handleError(e);
    } finally {
      this.scanning.set(false);
    }
  }

  removeSelectedSeries(): void {
    void this.startSeriesRemoval([...this.history.selectedSeries()]);
  }

  removeSelectedEpisodes(): void {
    const ids = this.history.selected();
    const episodes = this.history.visibleEpisodes().filter((e) => ids.has(e.episodeId));
    if (episodes.length === 0) return;
    this.pending.set({
      kind: 'episodes',
      episodes,
      seriesCount: 0,
      extra: 0,
      seriesIds: [],
      capped: false,
      catalogIds: [],
    });
  }

  closePending(): void {
    if (!this.removing()) this.pending.set(null);
  }

  cancel(): void {
    this.cancelRequested.set(true);
  }

  async confirm(): Promise<void> {
    const p = this.pending();
    if (!p || this.removing()) return;
    this.removing.set(true);
    this.cancelRequested.set(false);
    this.data.error.set(null);
    const deletedAll = new Set<string>(); // a Crunchyroll confirmou (204)
    const goneAll = new Set<string>(); // saíram do histórico (204) ou já não existiam (404)
    let failedCount = 0;
    let cancelled = false;
    let leftover = 0; // ainda listados no histórico depois de apagar
    let verified = p.kind !== 'series';
    let batch = [...p.episodes.map((e) => e.episodeId), ...p.catalogIds];
    const attempted = new Set(batch);
    let stillListed = new Set<string>();
    try {
      for (let round = 1; ; round++) {
        this.phase.set('Removendo…');
        this.progress.set({ done: 0, total: batch.length });
        const out = await this.cr.deleteEpisodes(batch, {
          onProgress: (done, total) => this.progress.set({ done, total }),
          isCancelled: () => this.cancelRequested(),
        });
        out.deleted.forEach((id) => {
          deletedAll.add(id);
          goneAll.add(id);
        });
        out.missing?.forEach((id) => goneAll.add(id));
        failedCount += out.failed.length;
        cancelled = !!out.cancelled;
        if (out.expired) throw new SessionExpiredError('Sessão expirada'); // o `finally` ainda reflete o que foi apagado
        if (p.kind !== 'series' || cancelled) break;
        // Confere o resultado de verdade: a Crunchyroll pode demorar a refletir e, depois de
        // apagar os recentes, os mais antigos das séries "sobem" para dentro da janela da API.
        this.progress.set(null);
        this.phase.set('Conferindo se tudo saiu do histórico…');
        await sleep(1500);
        let again;
        try {
          again = await this.cr.scanHistory(FULL_SCAN_LIMIT);
        } catch (e) {
          if (e instanceof SessionExpiredError) throw e;
          break; // não deu para conferir; o aviso final diz isso
        }
        verified = true;
        const listed = episodesOfSeries(again.episodes, p.seriesIds);
        stillListed = new Set(listed.map((e) => e.episodeId));
        leftover = listed.length;
        const fresh = listed.filter((e) => !attempted.has(e.episodeId));
        if (fresh.length === 0 || round >= MAX_REMOVE_ROUNDS) break;
        batch = fresh.map((e) => e.episodeId);
        batch.forEach((id) => attempted.add(id));
      }
      const n = deletedAll.size;
      this.notice.show(
        cancelled
          ? `Cancelado: ${plural(n, 'episódio removido', 'episódios removidos')}.`
          : failedCount
            ? `${n} removidos; ${failedCount} falharam. Veja o Diagnóstico.`
            : leftover > 0
              ? `${n} removidos, mas ${leftover} ainda aparecem no histórico da Crunchyroll. Atualize daqui a pouco; se continuar, abra o Diagnóstico.`
              : n === 0
                ? 'Esses episódios já não estavam no histórico.'
                : p.kind === 'series' && verified
                  ? `${plural(n, 'episódio removido', 'episódios removidos')}. Conferido: nada restou dessas séries no histórico.`
                  : `${plural(n, 'episódio removido', 'episódios removidos')}.`,
      );
    } catch (e) {
      this.data.handleError(e);
      if (e instanceof SessionExpiredError && deletedAll.size > 0) {
        this.notice.show(
          `A sessão expirou no meio: ${plural(deletedAll.size, 'episódio removido', 'episódios removidos')}; o restante continua no histórico. Entre de novo e repita a remoção.`,
        );
      }
    } finally {
      this.reflect(p, goneAll, stillListed);
      this.removing.set(false);
      this.progress.set(null);
      this.pending.set(null);
    }
  }

  /** Reflete na tela o que saiu do histórico, mesmo se algo falhou no meio. */
  private reflect(p: Pending, gone: Set<string>, stillListed: Set<string>): void {
    stillListed.forEach((id) => gone.delete(id)); // a Crunchyroll ainda lista: continua visível
    if (gone.size > 0) {
      this.data.episodes.update((list) => list.filter((e) => !gone.has(e.episodeId)));
      this.data.settings.saveHistoryCache(this.data.episodes());
      // A fila "Continuar assistindo" (e os widgets) não pode seguir mostrando o que acabou de sair.
      this.data.dropFromQueue(gone, p.kind === 'series' ? p.seriesIds : []);
      this.history.selected.update((s) => new Set([...s].filter((id) => !gone.has(id))));
      const alive = new Set(this.data.allSeries().map((s) => s.seriesId));
      this.history.selectedSeries.update((s) => new Set([...s].filter((id) => alive.has(id))));
    }
    if (p.kind === 'series') {
      // Cancelada ou concluída: não sobra seleção "fantasma" nem a barra de remover sem saída.
      this.history.selectMode.set(false);
      this.history.selectedSeries.set(new Set());
    }
  }
}
