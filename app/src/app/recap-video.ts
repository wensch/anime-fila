import { CoverOf, Slide, SLIDE_H, SLIDE_W } from './recap-slides';

const FPS = 30;
const BITRATE = 6_000_000;
/** Segundos de cada tela; as que têm mais o que ler ficam mais. */
const SECONDS: Record<string, number> = { capa: 2.4, 'mais-visto': 4.2, generos: 3.8, resumo: 4.5 };
const DEFAULT_SECONDS = 3.4;

/** O celular não codifica H.264 pelo WebView (ou o WebView é antigo demais). */
export class VideoUnsupportedError extends Error {}

export interface Shot {
  slide: Slide;
  start: number;
  seconds: number;
}

/** Quando cada tela entra no vídeo. */
export function videoPlan(slides: Slide[]): Shot[] {
  let start = 0;
  return slides.map((slide) => {
    const seconds = SECONDS[slide.id] ?? DEFAULT_SECONDS;
    const shot = { slide, start, seconds };
    start += seconds;
    return shot;
  });
}

/**
 * Filma as telas do recap num MP4 vertical (H.264, sem som), quadro a quadro: o resultado não depende
 * da velocidade do celular. Devolve null se foi cancelado.
 */
export async function encodeRecapVideo(
  slides: Slide[],
  cover: CoverOf,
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
  try {
    await output.start();
    const shots = videoPlan(slides);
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
      await source.add(at, 1 / FPS); // espera o codificador quando ele fica para trás
      // Devolve a vez à tela de vez em quando (andamento e botão Cancelar).
      if (f % 6 === 0) {
        opts.onProgress(f / frames);
        await new Promise((r) => setTimeout(r));
      }
    }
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
