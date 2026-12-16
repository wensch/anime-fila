export interface ListTextItem {
  title: string;
  /** Detalhe depois do nome (ex.: "Ep. 11 · há 1 h"). */
  note?: string;
}

/** A lista em texto (Markdown): serve para colar num .md ou .txt, num recado ou numa nota. */
export function buildAnimeListText(opts: {
  title: string;
  subtitle: string;
  items: ListTextItem[];
  generatedAt: string;
}): string {
  const lines = opts.items.map((i, n) => {
    const name = oneLine(i.title);
    return `${n + 1}. ${name}${i.note ? ` — ${oneLine(i.note)}` : ''}`;
  });
  return `# ${oneLine(opts.title)}\n\n${oneLine(opts.subtitle)} · gerado pelo CrunchySync em ${opts.generatedAt}\n\n${lines.join('\n')}\n`;
}

function oneLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}
