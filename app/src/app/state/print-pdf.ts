import { Capacitor } from '@capacitor/core';
import { PdfPrint } from '../pdf';
import { NoticeService } from './notice.service';

/**
 * Abre a página para salvar em PDF: no celular, a impressão do Android ("Salvar como PDF"); no
 * navegador, uma janela com o diálogo de impressão. Avisa o resultado.
 */
export async function printPdf(
  notice: NoticeService,
  html: string,
  fileName: string,
): Promise<void> {
  try {
    if (Capacitor.isNativePlatform()) {
      await PdfPrint.print({ html, title: fileName });
      notice.show('Na tela de impressão, escolha "Salvar como PDF".');
    } else {
      const w = window.open('', '_blank');
      if (!w) throw new Error('janela bloqueada');
      w.document.write(html);
      w.document.close();
      w.focus();
      setTimeout(() => w.print(), 600);
      notice.show('Na janela de impressão, escolha "Salvar como PDF".');
    }
  } catch {
    notice.show('Não consegui preparar o PDF.');
  }
}
