export interface Episode {
  episodeId: string;
  seriesId: string;
  seriesTitle: string;
  episodeTitle: string | null;
  episodeNumber: number | null;
  coverUrl: string | null;
  /** ISO 8601 ou null se a API não informou. */
  watchedAt: string | null;
  /** Quando o episódio foi lançado (ISO), se a API informou. */
  airedAt?: string | null;
  /** Até onde você assistiu, de 0 a 1 (1 = terminou), se a API informou. */
  progress?: number | null;
  /** Duração do episódio em milissegundos, se a API informou. */
  durationMs?: number | null;
  /** Onde o episódio fica na série (para achar o próximo): temporada e posição nela. */
  seasonId?: string | null;
  seasonNumber?: number | null;
  sequence?: number | null;
}

export interface Series {
  seriesId: string;
  title: string;
  coverUrl: string | null;
  episodeCount: number;
  lastWatchedAt: string | null;
  episodeIds: string[];
}

export interface DeleteOutcome {
  deleted: string[];
  /** Já não existiam no histórico (404): contam como removidos. */
  missing?: string[];
  failed: { id: string; error: string }[];
  /** true se o usuário cancelou antes de terminar. */
  cancelled?: boolean;
  /** true se a sessão caiu no meio: `deleted` traz o que já foi apagado antes disso. */
  expired?: boolean;
}

/** O que o catálogo informa sobre uma série (além da capa). */
export interface SeriesMeta {
  /** Temporada de anime em que a série passa ("winter-2026"), se o catálogo informar. */
  season: string | null;
  /** Todas as temporadas em que o catálogo diz que a série passa (séries longas têm várias). */
  tags?: string[];
  genres: string[];
}
