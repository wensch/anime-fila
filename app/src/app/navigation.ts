/** Estado da interface relevante para decidir o que o botão Voltar do Android faz. */
export interface BackState {
  updateOpen: boolean;
  updateBusy: boolean;
  /** O recap do ano está aberto, por cima de tudo. */
  recapOpen: boolean;
  /** A escolha de perfil está aberta. */
  profilesOpen: boolean;
  scanning: boolean;
  removing: boolean;
  pendingOpen: boolean;
  menuOpen: boolean;
  diagOpen: boolean;
  filtersOpen: boolean;
  selectMode: boolean;
  episodesSelected: number;
  /** Há uma série aberta pelo card (a faixa "← Voltar" está na tela). */
  drilling: boolean;
  tab: 'now' | 'season' | 'history';
}

export type BackAction =
  | 'consume'
  | 'closeUpdate'
  | 'closeRecap'
  | 'closeProfiles'
  | 'closePending'
  | 'closeMenu'
  | 'closeDiag'
  | 'closeFilters'
  | 'exitSelectMode'
  | 'clearEpisodeSelection'
  | 'leaveDrill'
  | 'toNow'
  | 'exit';

/**
 * Do mais "por cima" para o mais "por baixo": avisos, menus e painéis fecham primeiro, depois a
 * seleção, depois a série aberta volta de onde veio, as outras telas voltam para Agora e só então o
 * app sai. Operações em andamento (remover, conferir histórico, baixar) consomem o Voltar sem fazer nada.
 */
export function backAction(s: BackState): BackAction {
  if (s.updateOpen) return s.updateBusy ? 'consume' : 'closeUpdate';
  if (s.profilesOpen) return 'closeProfiles';
  if (s.recapOpen) return 'closeRecap';
  if (s.scanning || s.removing) return 'consume';
  if (s.pendingOpen) return 'closePending';
  if (s.menuOpen) return 'closeMenu';
  if (s.diagOpen) return 'closeDiag';
  if (s.filtersOpen) return 'closeFilters';
  if (s.selectMode) return 'exitSelectMode';
  if (s.episodesSelected > 0) return 'clearEpisodeSelection';
  if (s.drilling) return 'leaveDrill';
  if (s.tab !== 'now') return 'toNow';
  return 'exit';
}
