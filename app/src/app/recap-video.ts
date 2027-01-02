import { BAR_PACKETS, BAR_S, musicBars, PACKET_S, parseAdts } from './recap-music';
import { CoverOf, drawMusicCredit, Slide, SLIDE_H, SLIDE_W } from './recap-slides';

const FPS = 30;
const BITRATE = 6_000_000;
/** AAC-LC, 48 kHz, estéreo. */
const AAC_CONFIG: AudioDecoderConfig = {
  codec: 'mp4a.40.2',
  sampleRate: 48_000,
  numberOfChannels: 2,
  description: new Uint8Array([0x11, 0x90]),
};
/** Compassos da música em cada tela: a troca cai sempre na batida. A última fica mais, com o final da música. */
const SLIDE_BARS = 2;
const LAST_BARS = 3;

/** O celular não codifica H.264 pelo WebView (ou o WebView é antigo demais). */
export class VideoUnsupportedError extends Error {}

export interface Shot {
  slide: Slide;
  start: number;
  seconds: number;
}

/** Quando cada tela entra no vídeo. */
export function videoPlan(slides: Slide[]): Shot[] {
  return slides.map((slide, i) => ({
    slide,
    start: i * SLIDE_BARS * BAR_S,
    seconds: (i === slides.length - 1 ? LAST_BARS : SLIDE_BARS) * BAR_S,
  }));
}

/**
 * Filma as telas do recap num MP4 vertical (H.264 e AAC), quadro a quadro: o resultado não depende
 * da velocidade do celular. `music` é a trilha em ADTS; null = vídeo mudo. Devolve null se foi cancelado.
 */
export async function encodeRecapVideo(
  slides: Slide[],
  cover: CoverOf,
  music: Uint8Array | null,
  opts: { onProgress: (done: number) => void; isCancelled: () => boolean },
): Promise<Uint8Array | null> {
  const mb = await import('mediabunny');
  // Aparelho simples pode não aceitar 1080p: cai para 720p.
  const scale = (await supported(mb, 1)) ? 1 : (await supported(mb, 2 / 3)) ? 2 / 3 : 0;
  if (scale === 0) throw new VideoUnsupportedError('H.264 indisponível');

  const canvas = document.createElement('canvas');
  canvas.width = SLIDE_W * scale;
  canvas.height = SLIDE_H * scale;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.scale(scale, scale);

  const target = new mb.BufferTarget();
  const output = new mb.Output({
    format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }),
    target,
  });
  const source = new mb.CanvasSource(canvas, {
    codec: 'avc',
    bitrate: BITRATE * scale,
    keyFrameInterval: 2,
  });
  output.addVideoTrack(source, { frameRate: FPS });
  const audio = music && new mb.EncodedAudioPacketSource('aac');
  if (audio) output.addAudioTrack(audio);
  try {
    await output.start();
    const shots = videoPlan(slides);
    // A música já vem pronta em AAC e só é copiada: não depende de o celular saber codificar som.
    const track = audio && { audio, packets: parseAdts(music), bars: musicBars(slides.length) };
    let sent = 0;
    const addMusic = async (until: number) => {
      if (!track) return;
      for (; sent < track.bars.length * BAR_PACKETS && sent * PACKET_S < until; sent++) {
        const bar = track.bars[Math.floor(sent / BAR_PACKETS)];
        // O primeiro pacote do arquivo é só o aquecimento do codificador.
        const data = track.packets[1 + bar * BAR_PACKETS + (sent % BAR_PACKETS)];
        await track.audio.add(
          new mb.EncodedPacket(data, 'key', sent * PACKET_S, PACKET_S),
          sent === 0 ? { decoderConfig: AAC_CONFIG } : undefined,
        );
      }
    };
    const last = shots[shots.length - 1];
    const frames = Math.round((last.start + last.seconds) * FPS);
    let i = 0;
    for (let f = 0; f < frames; f++) {
      if (opts.isCancelled()) {
        await output.cancel();
        return null;
      }
      const at = f / FPS;
      while (i < shots.length - 1 && at >= shots[i + 1].start) i++;
      shots[i].slide.draw(ctx, at - shots[i].start, cover);
      if (track && i === shots.length - 1) drawMusicCredit(ctx, at - shots[i].start);
      await addMusic(at);
      await source.add(at, 1 / FPS); // espera o codificador quando ele fica para trás
      // Devolve a vez à tela de vez em quando (andamento e botão Cancelar).
      if (f % 6 === 0) {
        opts.onProgress(f / frames);
        await new Promise((r) => setTimeout(r));
      }
    }
    await addMusic(Infinity);
    await output.finalize();
  } catch (e) {
    if (output.state !== 'finalized' && output.state !== 'canceled')
      await output.cancel().catch(() => undefined);
    throw e;
  }
  opts.onProgress(1);
  return new Uint8Array(target.buffer!);
}

function supported(mb: typeof import('mediabunny'), scale: number): Promise<boolean> {
  return mb
    .canEncodeVideo('avc', {
      width: SLIDE_W * scale,
      height: SLIDE_H * scale,
      bitrate: BITRATE * scale,
    })
    .catch(() => false);
}

/** Base64 em pedaços múltiplos de 3 bytes: cada um pode ser gravado em sequência no mesmo arquivo. */
export function* base64Chunks(bytes: Uint8Array, size = 3 * 256 * 1024): Generator<string> {
  for (let i = 0; i < bytes.length; i += size) {
    const part = bytes.subarray(i, i + size);
    let s = '';
    for (let j = 0; j < part.length; j += 0x8000)
      s += String.fromCharCode(...part.subarray(j, j + 0x8000));
    yield btoa(s);
  }
}
