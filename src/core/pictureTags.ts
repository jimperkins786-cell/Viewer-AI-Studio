/**
 * The tags that may be read from a picture, by the name RedGIFs uses, with their places in the model's list.
 * Only those that proved right on labelled clips. It misses many, but what it names is mostly there. Left out
 * are for example hair colours, creampie, handjob and POV, which it missed or got wrong too often.
 */
const USEFUL: Array<[string, number[]]> = [
  ['blowjob', [663]],
  ['missionary', [1505]],
  ['doggystyle', [1131, 725]],
  ['cowgirl', [1083, 674]],
  ['lesbian', [181]],
  ['masturbating', [964, 1222]],
  ['anal', [787]],
  ['pussy eating', [2435]],
  ['threesome', [1506, 3102, 2472]],
  ['titty fuck', [859]],
  ['footjob', [2908]],
];
/** The page of a comic. Named first, as an act alone finds mostly real clips. */
const COMIC = 59;
/** child, baby, kindergarten uniform, oppai loli, rape */
const UNSAFE = [641, 2943, 4020, 4081, 1105];

const SURE = 0.4;
const MOST = 4;

/** Turns the model's ratings into tags to search with. */
export function readTags(ratings: ArrayLike<number>): string[] {
  const rate = (places: number[]) => 1 / (1 + Math.exp(-Math.max(...places.map((i) => ratings[i]))));
  if (rate(UNSAFE) > SURE) return [];
  const acts = USEFUL.map(([tag, places]) => ({ tag, sure: rate(places) }))
    .filter((t) => t.sure > SURE)
    .sort((a, b) => b.sure - a.sure)
    .slice(0, MOST)
    .map((t) => t.tag);
  return rate([COMIC]) > SURE ? ['hentai', ...acts] : acts;
}
