import { describe, expect, it } from 'vitest';
import { famousFirst } from './famous';

const order = (...titles: string[]) =>
  famousFirst(titles.map((title) => ({ title }))).map((s) => s.title);

describe('animes famosos primeiro', () => {
  it('põe os conhecidos na frente e mantém a ordem dos outros', () => {
    expect(order('Kill Blue', 'Frieren e a Jornada para o Além', 'Erased', 'ONE PIECE')).toEqual([
      'ONE PIECE',
      'Frieren e a Jornada para o Além',
      'Kill Blue',
      'Erased',
    ]);
  });

  it('entende acento e pontuação, e mostra uma série por franquia', () => {
    expect(order('Re:ZERO', 'Ataque dos Titãs', 'Dr. STONE', 'Naruto', 'Naruto Shippuden')).toEqual(
      ['Naruto', 'Ataque dos Titãs', 'Re:ZERO', 'Dr. STONE'],
    );
  });

  it('só vale a palavra inteira', () => {
    expect(order('Fateful Days', 'Bleach')).toEqual(['Bleach', 'Fateful Days']);
  });
});
