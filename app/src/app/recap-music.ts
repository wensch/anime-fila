/** Trilha do vídeo: 19 compassos em AAC (ADTS), cortados para cada compasso caber em pacotes inteiros. */
export const MUSIC_URL = 'recap-musica.aac';
export const PACKET_S = 1024 / 48_000;
export const BAR_PACKETS = 91;
export const BAR_S = BAR_PACKETS * PACKET_S;

const INTRO = 2;
const BODY = 14;
const ENDING = 3;

/**
 * Que compassos do arquivo tocam num vídeo com essa quantidade de telas: a subida na capa, a batida nas
 * telas do meio e o final da música no resumo. A harmonia se repete a cada 2 compassos, o tanto de uma
 * tela, então pular do meio para o final não se percebe.
 */
export function musicBars(slides: number): number[] {
  const middle = Math.max(0, slides - 2) * 2;
  return [
    ...(slides > 1 ? Array.from({ length: INTRO }, (_, i) => i) : []),
    ...Array.from({ length: middle }, (_, i) => INTRO + (i % BODY)),
    ...Array.from({ length: ENDING }, (_, i) => INTRO + BODY + i),
  ];
}

/** Separa os pacotes AAC de um arquivo ADTS, sem os cabeçalhos. */
export function parseAdts(bytes: Uint8Array): Uint8Array[] {
  const packets: Uint8Array[] = [];
  for (let i = 0; i + 7 <= bytes.length;) {
    if (bytes[i] !== 0xff || (bytes[i + 1] & 0xf0) !== 0xf0) throw new Error('ADTS inválido');
    const header = bytes[i + 1] & 1 ? 7 : 9;
    const size = ((bytes[i + 3] & 3) << 11) | (bytes[i + 4] << 3) | (bytes[i + 5] >> 5);
    if (size <= header || i + size > bytes.length) throw new Error('ADTS cortado');
    packets.push(bytes.subarray(i + header, i + size));
    i += size;
  }
  return packets;
}
