import { Injectable, signal } from '@angular/core';

export interface LogEntry {
  at: string;
  line: string;
}

const MAX = 60;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * Registro das chamadas de rede para depuração no celular (tela "Diagnóstico").
 * Nunca recebe senhas, tokens ou corpos de requisição: só método, caminho, status e erro.
 */
@Injectable({ providedIn: 'root' })
export class DiagnosticsService {
  readonly entries = signal<LogEntry[]>([]);
  /** Valores que nunca devem aparecer no registro (por exemplo, o código da conta). */
  private readonly hidden = new Set<string>();

  /** Passa a esconder `value` em tudo que for registrado ou mostrado com `mask`. */
  hide(value: string | null | undefined): void {
    if (value && value.length >= 4) this.hidden.add(value);
  }

  /** Troca o código da conta (e qualquer UUID) por {conta}/{id}: o texto pode ir para suporte. */
  mask(text: string): string {
    let t = text;
    for (const h of this.hidden) t = t.split(h).join('{conta}');
    return t.replace(UUID, '{id}');
  }

  log(line: string): void {
    const entry = { at: new Date().toISOString().slice(11, 19), line: this.mask(line) };
    this.entries.update((list) => [entry, ...list].slice(0, MAX));
  }

  clear(): void {
    this.entries.set([]);
  }

  asText(): string {
    return this.entries()
      .map((e) => `${e.at} ${e.line}`)
      .reverse()
      .join('\n');
  }
}
