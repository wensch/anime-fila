import { describe, expect, it } from 'vitest';
import { PDF_COLUMNS, buildAnimeListHtml, escapeHtml, pdfFileName } from './pdf';

const list = (items: { title: string; coverUrl: string | null }[]) => ({
  title: 'Animes assistidos em novembro de 2026',
  subtitle: '3 animes · Outono 2026',
  items,
  generatedAt: '29/11/2026 00:40',
});

describe('PDF da lista de animes', () => {
  it('escapa HTML em títulos e endereços', () => {
    expect(escapeHtml(`<b>"A" & 'B'</b>`)).toBe(
      '&lt;b&gt;&quot;A&quot; &amp; &#39;B&#39;&lt;/b&gt;',
    );
    const html = buildAnimeListHtml(
      list([{ title: '<script>alert(1)</script>', coverUrl: 'https://img/x.jpg"onerror="x' }]),
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('"onerror="x');
  });

  it('monta uma grade de 3 por linha e completa a última linha', () => {
    const items = Array.from({ length: 7 }, (_, i) => ({
      title: `Anime ${i + 1}`,
      coverUrl: `https://img/${i + 1}.jpg`,
    }));
    const html = buildAnimeListHtml(list(items));
    expect(PDF_COLUMNS).toBe(3);
    expect(html.match(/<tr>/g)).toHaveLength(3); // 3 + 3 + 1
    expect(html.match(/<td><\/td>/g)).toHaveLength(2); // a última linha tem 2 células vazias
    expect(html.match(/<img /g)).toHaveLength(7);
    expect(html).toContain('Anime 7');
  });

  it('sem capa (ou com endereço que não é https) mostra a inicial; sem itens avisa', () => {
    const html = buildAnimeListHtml(
      list([
        { title: 'frieren', coverUrl: null },
        { title: 'Solo', coverUrl: 'http://img/x.jpg' },
        { title: 'Dandadan', coverUrl: 'javascript:alert(1)' },
      ]),
    );
    expect(html).not.toContain('<img ');
    expect(html).toContain('<div class="ph">F</div>');
    expect(buildAnimeListHtml(list([]))).toContain('Nenhum anime nesta lista.');
  });

  it('título, resumo e data aparecem; o nome do arquivo é seguro', () => {
    const html = buildAnimeListHtml(list([{ title: 'A', coverUrl: null }]));
    expect(html).toContain('<h1>Animes assistidos em novembro de 2026</h1>');
    expect(html).toContain('3 animes · Outono 2026');
    expect(html).toContain('Gerado pelo CrunchySync em 29/11/2026 00:40');
    expect(pdfFileName('Animes: nov/2026 · Outono "2026"')).toBe('Animes nov 2026 · Outono 2026');
    expect(pdfFileName('///')).toBe('CrunchySync');
  });
});
