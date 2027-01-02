/** Franquias que quase todo fã reconhece, da mais conhecida para a menos, com as variações do nome. */
const FAMOUS: string[][] = [
  ['one piece'],
  ['demon slayer', 'kimetsu no yaiba'],
  ['jujutsu kaisen'],
  ['solo leveling'],
  ['naruto', 'boruto'],
  ['attack on titan', 'ataque dos titas', 'shingeki no kyojin'],
  ['dragon ball'],
  ['frieren'],
  ['chainsaw man'],
  ['my hero academia', 'boku no hero'],
  ['spy x family'],
  ['bleach'],
  ['dandadan', 'dan da dan'],
  ['hunter x hunter'],
  ['fullmetal alchemist'],
  ['death note'],
  ['one punch man'],
  ['black clover'],
  ['blue lock'],
  ['haikyu', 'haikyuu'],
  ['kaiju no 8', 'kaiju n 8'],
  ['oshi no ko'],
  ['re zero'],
  ['slime'],
  ['the apothecary diaries', 'diarios de uma apotecaria'],
  ['mushoku tensei'],
  ['sword art online'],
  ['dr stone'],
  ['hell s paradise'],
  ['vinland saga'],
  ['tokyo ghoul'],
  ['tokyo revengers'],
  ['mob psycho'],
  ['fairy tail'],
  ['jojo s bizarre adventure'],
  ['konosuba'],
  ['overlord'],
  ['the rising of the shield hero'],
  ['classroom of the elite'],
  ['sakamoto days'],
  ['gachiakuta'],
  ['wind breaker'],
  ['fate'],
  ['ranking of kings'],
];

const normal = (title: string): string =>
  ` ${title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;

/** As séries mais famosas primeiro, uma por franquia; as desconhecidas vêm depois, na ordem em que estavam. */
export function famousFirst<T extends { title: string }>(series: readonly T[]): T[] {
  const famous = new Map<number, T>();
  const others: T[] = [];
  for (const s of series) {
    const title = normal(s.title);
    const rank = FAMOUS.findIndex((names) => names.some((n) => title.includes(` ${n} `)));
    if (rank < 0) others.push(s);
    else if (!famous.has(rank)) famous.set(rank, s);
  }
  return [...[...famous].sort(([a], [b]) => a - b).map(([, s]) => s), ...others];
}
