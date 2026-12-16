import { describe, expect, it } from 'vitest';
import { buildAnimeListText } from './list-text';

describe('buildAnimeListText', () => {
  it('monta título, resumo e lista numerada', () => {
    const out = buildAnimeListText({
      title: 'Animes que estou assistindo',
      subtitle: '2 animes nos últimos 30 dias',
      items: [{ title: 'Frieren', note: 'Ep. 10 · há 5 dias' }, { title: 'Dandadan' }],
      generatedAt: '16/12/2026',
    });
    expect(out).toBe(
      '# Animes que estou assistindo\n\n2 animes nos últimos 30 dias · gerado pelo CrunchySync em 16/12/2026\n\n1. Frieren — Ep. 10 · há 5 dias\n2. Dandadan\n',
    );
  });

  it('títulos com quebra de linha ou espaços sobrando viram uma linha só', () => {
    const out = buildAnimeListText({
      title: 'T',
      subtitle: 'S',
      items: [{ title: '  Um\n  título   longo ' }],
      generatedAt: 'hoje',
    });
    expect(out).toContain('1. Um título longo\n');
  });
});
