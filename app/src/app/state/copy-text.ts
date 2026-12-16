import { NoticeService } from './notice.service';

/** Copia o texto para a área de transferência e avisa; sem permissão, usa o método antigo. */
export async function copyText(notice: NoticeService, text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      if (!ok) throw new Error('copy');
    } catch {
      notice.show('Não consegui copiar a lista.');
      return;
    }
  }
  notice.show('Lista copiada. Cole em qualquer app (serve como .md ou .txt).');
}
