import { describe, expect, it } from 'vitest';
import { parseMoved } from './move';

describe('histórico vindo do app antigo', () => {
  const ep = { episodeId: 'E1', seriesId: 'S1' };

  it('aceita a cópia com dono e descarta itens quebrados', () => {
    const moved = parseMoved(JSON.stringify({ owner: 'conta', episodes: [ep, null, {}] }));
    expect(moved).toEqual({ owner: 'conta', episodes: [ep] });
  });

  it('recusa cópia ausente, corrompida, vazia ou sem dono', () => {
    expect(parseMoved(undefined)).toBeNull();
    expect(parseMoved('{')).toBeNull();
    expect(parseMoved(JSON.stringify({ owner: 'conta', episodes: [] }))).toBeNull();
    expect(parseMoved(JSON.stringify({ owner: null, episodes: [ep] }))).toBeNull();
  });
});
