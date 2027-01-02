import { describe, expect, it } from 'vitest';
import { BackState, backAction } from './navigation';

const base: BackState = {
  updateOpen: false,
  updateBusy: false,
  recapOpen: false,
  profilesOpen: false,
  scanning: false,
  removing: false,
  pendingOpen: false,
  menuOpen: false,
  diagOpen: false,
  filtersOpen: false,
  selectMode: false,
  episodesSelected: 0,
  drilling: false,
  tab: 'now',
};
const st = (o: Partial<BackState>): BackState => ({ ...base, ...o });

describe('botão Voltar', () => {
  it('na tela Agora, sai do app', () => {
    expect(backAction(base)).toBe('exit');
  });
  it('de Temporada e de Histórico volta para Agora (e só depois sai)', () => {
    expect(backAction(st({ tab: 'season' }))).toBe('toNow');
    expect(backAction(st({ tab: 'history' }))).toBe('toNow');
  });
  it('com uma série aberta, volta de onde ela veio antes de ir para Agora', () => {
    expect(backAction(st({ tab: 'history', drilling: true }))).toBe('leaveDrill');
  });
  it('fecha painéis e menus antes de navegar', () => {
    expect(backAction(st({ tab: 'history', filtersOpen: true }))).toBe('closeFilters');
    expect(backAction(st({ diagOpen: true, filtersOpen: true }))).toBe('closeDiag');
    expect(backAction(st({ menuOpen: true, diagOpen: true }))).toBe('closeMenu');
    expect(backAction(st({ pendingOpen: true, menuOpen: true }))).toBe('closePending');
    expect(backAction(st({ tab: 'season', menuOpen: true }))).toBe('closeMenu');
  });
  it('sai da seleção antes de trocar de tela', () => {
    expect(backAction(st({ tab: 'history', selectMode: true }))).toBe('exitSelectMode');
    expect(backAction(st({ tab: 'history', episodesSelected: 3 }))).toBe('clearEpisodeSelection');
    expect(backAction(st({ tab: 'history', drilling: true, episodesSelected: 2 }))).toBe(
      'clearEpisodeSelection',
    );
  });
  it('o recap aberto fecha antes de qualquer outra coisa, menos do aviso de atualização', () => {
    expect(backAction(st({ recapOpen: true, menuOpen: true, tab: 'season' }))).toBe('closeRecap');
    expect(backAction(st({ recapOpen: true, updateOpen: true }))).toBe('closeUpdate');
  });
  it('durante remoção ou conferência, Voltar não faz nada', () => {
    expect(backAction(st({ removing: true, pendingOpen: true }))).toBe('consume');
    expect(backAction(st({ scanning: true }))).toBe('consume');
  });
  it('o aviso de atualização fecha primeiro, mas não durante o download', () => {
    expect(backAction(st({ updateOpen: true, pendingOpen: true }))).toBe('closeUpdate');
    expect(backAction(st({ updateOpen: true, updateBusy: true }))).toBe('consume');
  });
});
