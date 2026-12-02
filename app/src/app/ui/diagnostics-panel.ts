import { Component, inject, signal } from '@angular/core';
import { ApiConfig, isCrunchyrollUrl } from '../endpoints';
import { CrunchyrollService } from '../crunchyroll.service';
import { DiagnosticsService } from '../diagnostics.service';
import { SettingsService } from '../settings.service';
import { UpdateService } from '../update.service';
import { DataStore } from '../state/data.store';
import { NavService } from '../state/nav.service';
import { NoticeService } from '../state/notice.service';
import { WidgetSync } from '../state/widget-sync.service';

/** Diagnóstico: registro de chamadas, versão, ferramentas de investigação e configuração da API. */
@Component({
  selector: 'app-diagnostics',
  templateUrl: './diagnostics-panel.html',
})
export class DiagnosticsPanel {
  private readonly cr = inject(CrunchyrollService);
  private readonly notice = inject(NoticeService);
  protected readonly data = inject(DataStore);
  protected readonly nav = inject(NavService);
  protected readonly widgets = inject(WidgetSync);
  protected readonly settings = inject(SettingsService);
  protected readonly diag = inject(DiagnosticsService);
  protected readonly update = inject(UpdateService);

  protected readonly showAdvanced = signal(false);
  protected readonly probing = signal(false);
  protected readonly copied = signal(false);

  /** Sonda de leitura: registra no Diagnóstico a forma das respostas de endpoints candidatos. */
  protected async probeApi(): Promise<void> {
    if (this.probing()) return;
    this.probing.set(true);
    try {
      const episodes = this.data.episodes();
      await this.cr.probeApi({
        episodeIds: episodes.slice(0, 3).map((e) => e.episodeId),
        seriesId: episodes[0]?.seriesId ?? null,
      });
    } catch (e) {
      this.data.handleError(e);
    } finally {
      this.probing.set(false);
    }
  }

  protected saveConfig(values: Partial<Record<keyof ApiConfig, string>>): void {
    if (values.baseUrl !== undefined && !isCrunchyrollUrl(values.baseUrl)) {
      this.notice.show('URL base inválida: use https://www.crunchyroll.com (só crunchyroll.com).');
      return;
    }
    this.settings.setConfig({ ...this.settings.config(), ...values });
    this.notice.show('Configurações salvas.');
  }

  protected async copyLog(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.diag.asText());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      /* sem permissão de clipboard: o usuário pode tirar print do log */
    }
  }
}
