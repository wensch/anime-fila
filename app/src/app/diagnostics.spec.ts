import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { DiagnosticsService } from './diagnostics.service';

describe('Diagnóstico não vaza o código da conta', () => {
  it('esconde o código registrado e qualquer UUID', () => {
    const d = new DiagnosticsService();
    d.hide('conta-secreta-123');
    d.log('GET /content/v2/conta-secreta-123/watch-history -> 500');
    d.log('device 3f2b8c1e-9d4a-4e7b-8a21-5c6d7e8f9a0b falhou');
    const text = d.asText();
    expect(text).not.toContain('conta-secreta-123');
    expect(text).not.toContain('3f2b8c1e');
    expect(text).toContain('/content/v2/{conta}/watch-history');
    expect(d.mask('em /x/conta-secreta-123/y')).toBe('em /x/{conta}/y');
  });

  it('valores curtos demais não são escondidos (evita apagar texto comum)', () => {
    const d = new DiagnosticsService();
    d.hide('ab');
    expect(d.mask('abacaxi')).toBe('abacaxi');
  });
});
