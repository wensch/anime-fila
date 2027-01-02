import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BAR_PACKETS, BAR_S, musicBars, parseAdts } from './recap-music';
import { Slide } from './recap-slides';
import { videoPlan } from './recap-video';

describe('música do vídeo', () => {
  const packets = parseAdts(new Uint8Array(readFileSync('public/recap-musica.aac')));

  it('o arquivo tem todos os compassos que qualquer vídeo usa', () => {
    for (let n = 1; n <= 15; n++)
      expect(packets.length).toBeGreaterThanOrEqual(
        1 + (Math.max(...musicBars(n)) + 1) * BAR_PACKETS,
      );
  });

  it('dura o mesmo que o vídeo e sempre acaba no final da música', () => {
    for (let n = 2; n <= 12; n++) {
      const slides = Array.from({ length: n }, (_, i): Slide => ({
        id: String(i),
        text: '',
        draw: () => undefined,
      }));
      const last = videoPlan(slides)[n - 1];
      expect(musicBars(n).length * BAR_S).toBeCloseTo(last.start + last.seconds);
      expect(musicBars(n).slice(-3)).toEqual([16, 17, 18]);
    }
  });

  it('recusa arquivo que não é ADTS', () => {
    expect(() => parseAdts(new Uint8Array(20))).toThrow();
  });
});
