import { registerPlugin } from '@capacitor/core';

/** Ponte com o plugin Android `PdfPrint`: abre a impressão do sistema ("Salvar como PDF"). */
export interface PdfPrintPlugin {
  print(opts: { html: string; title: string }): Promise<void>;
}

export const PdfPrint = registerPlugin<PdfPrintPlugin>('PdfPrint');

export interface PdfItem {
  title: string;
  coverUrl: string | null;
}

export interface PdfList {
  /** Título do documento, por exemplo "Animes assistidos em novembro de 2026". */
  title: string;
  /** Linha abaixo do título (filtros e total). */
  subtitle: string;
  items: PdfItem[];
  /** Quando foi gerado (texto). */
  generatedAt: string;
}

export const PDF_COLUMNS = 3;

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Só imagens https entram no PDF (nada de endereços locais ou scripts). */
function safeUrl(u: string | null): string | null {
  return u && /^https:\/\//i.test(u) ? u : null;
}

/** Nome de arquivo sugerido para o PDF (o Android usa o nome do trabalho de impressão). */
export function pdfFileName(title: string): string {
  return (
    title
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80) || 'CrunchySync'
  );
}

/**
 * Página HTML da lista: título, resumo e uma grade 3 por linha com foto e nome. Usa tabela (as linhas
 * nunca se partem entre páginas) e fica legível em A4. Todo texto é escapado.
 */
export function buildAnimeListHtml(list: PdfList): string {
  const cell = (it: PdfItem): string => {
    const url = safeUrl(it.coverUrl);
    const img = url
      ? `<img src="${escapeHtml(url)}" alt="">`
      : `<div class="ph">${escapeHtml(it.title.charAt(0).toUpperCase())}</div>`;
    return `<td>${img}<p>${escapeHtml(it.title)}</p></td>`;
  };
  const rows: string[] = [];
  for (let i = 0; i < list.items.length; i += PDF_COLUMNS) {
    const chunk = list.items.slice(i, i + PDF_COLUMNS);
    const cells = chunk.map(cell);
    while (cells.length < PDF_COLUMNS) cells.push('<td></td>');
    rows.push(`<tr>${cells.join('')}</tr>`);
  }
  const body =
    list.items.length === 0
      ? '<p class="empty">Nenhum anime nesta lista.</p>'
      : `<table>${rows.join('')}</table>`;
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>${escapeHtml(list.title)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: sans-serif; color: #111; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .sub { font-size: 12px; color: #444; margin: 0 0 2px; }
  .gen { font-size: 10px; color: #777; margin: 0 0 14px; }
  table { width: calc(100% + 12px); margin: 0 -6px; border-collapse: collapse; table-layout: fixed; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  td { width: 33.333%; padding: 0 6px 12px; vertical-align: top; }
  img { display: block; width: 100%; height: auto; aspect-ratio: 16 / 9; object-fit: cover; border-radius: 6px; background: #ddd; }
  .ph { width: 100%; aspect-ratio: 16 / 9; border-radius: 6px; background: #ddd; color: #888; font-size: 28px; font-weight: 700; text-align: center; padding-top: 14%; }
  p { font-size: 11px; font-weight: 600; line-height: 1.25; margin: 4px 0 0; }
  .empty { font-size: 13px; color: #555; }
</style></head><body>
<h1>${escapeHtml(list.title)}</h1>
<p class="sub">${escapeHtml(list.subtitle)}</p>
<p class="gen">Gerado pelo CrunchySync em ${escapeHtml(list.generatedAt)}</p>
${body}
</body></html>`;
}
