import { describe, expect, it } from 'vitest';
import { Slide } from './recap-slides';
import { base64Chunks, videoPlan } from './recap-video';

describe('vídeo do recap', () => {
  it('encadeia as telas sem buraco', () => {
    const slide = (id: string): Slide => ({ id, text: id, draw: () => undefined });
    const plan = videoPlan(['capa', 'animes', 'resumo'].map(slide));
    expect(plan[0].start).toBe(0);
    plan.slice(1).forEach((s, i) => expect(s.start).toBe(plan[i].start + plan[i].seconds));
  });

  it('os pedaços em base64, juntos, são o arquivo inteiro', () => {
    const bytes = Uint8Array.from({ length: 1000 }, (_, i) => i % 256);
    const parts = [...base64Chunks(bytes, 300)];
    expect(parts).toHaveLength(4);
    expect(parts.join('')).toBe(Buffer.from(bytes).toString('base64'));
  });
});
