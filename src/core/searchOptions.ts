/** Which differences a search forgives, and where in a post it looks. Shared by posts and comments. */

export type SearchDifference = 'marks' | 'forms' | 'typos' | 'caps';
export type SearchPlace = 'title' | 'text' | 'flair' | 'link';

export interface Matching {
  /** Only the words as typed. Capitals are a choice of their own. */
  exact: boolean;
  /** Differences that count although the search is fuzzy; for capitals also when it is exact. */
  strict?: readonly SearchDifference[];
  /** Empty: anywhere. */
  places?: readonly SearchPlace[];
}

export const DIFFERENCES: Array<{ id: SearchDifference; label: string; example: string }> = [
  { id: 'marks', label: 'Spaces, dashes, underscores', example: 'omniman = Omni-Man' },
  { id: 'forms', label: 'Word forms and synonyms', example: 'fix = fixed, repair' },
  { id: 'typos', label: 'Typos', example: 'omnimam = omniman' },
  { id: 'caps', label: 'Capitals', example: 'nasa = NASA' },
];

export const PLACES: Array<{ id: SearchPlace; label: string; field: string }> = [
  { id: 'title', label: 'Title', field: 'title' },
  { id: 'text', label: 'Post text', field: 'selftext' },
  { id: 'flair', label: 'Flair', field: 'flair' },
  { id: 'link', label: 'Link', field: 'url' },
];

/** What can be typed into the search box. `insert` ends where the cursor should be. */
export const SEARCH_TERMS: Array<{ insert: string; after?: string; code: string; meaning: string }> = [
  { insert: '"', after: '"', code: '"dune art"', meaning: 'Exactly this phrase, capitals too' },
  { insert: '+', code: '+word', meaning: 'Must be there, spelled like this' },
  { insert: '-', code: '-word', meaning: 'Leave out' },
  { insert: 'OR ', code: 'cat OR dog', meaning: 'Either one' },
  { insert: 'title:', code: 'title:word', meaning: 'Only this word in the title' },
  { insert: 'text:', code: 'text:word', meaning: 'Only this word in the post text' },
  { insert: 'author:', code: 'author:name', meaning: 'By this person' },
  { insert: 'sub:', code: 'sub:name', meaning: 'In this community' },
  { insert: 'flair:', code: 'flair:art', meaning: 'With this flair' },
  { insert: 'site:', code: 'site:imgur.com', meaning: 'Links to this website' },
  { insert: 'score:>', code: 'score:>100', meaning: 'More than 100 points' },
  { insert: 'comments:>', code: 'comments:>50', meaning: 'More than 50 comments' },
  { insert: 'after:', code: 'after:2025-06', meaning: 'Posted since then; before: also works' },
];

const LOOSE: SearchDifference[] = ['marks', 'forms', 'typos'];

export function forgives(m: Matching, d: SearchDifference): boolean {
  if (m.exact && d !== 'caps') return false;
  return !m.strict?.includes(d);
}

/** Nothing but the words as typed: what the Exact button stands for. */
export const onlyAsTyped = (m: Matching): boolean => LOOSE.every((d) => !forgives(m, d));

/** The settings after one difference was switched. All three spelling ones off is the same as Exact. */
export function toggleDifference(m: Matching, d: SearchDifference): { searchExact: boolean; searchStrict: SearchDifference[] } {
  const strict = DIFFERENCES.map((x) => x.id).filter((x) => (x === d ? forgives(m, x) : !forgives(m, x)));
  const exact = LOOSE.every((x) => strict.includes(x));
  return { searchExact: exact, searchStrict: exact ? strict.filter((x) => x === 'caps') : strict };
}

/** Exact on or off as a whole. The choice about capitals stays. */
export function withExact(m: Matching, exact: boolean): { searchExact: boolean; searchStrict: SearchDifference[] } {
  return { searchExact: exact, searchStrict: forgives(m, 'caps') ? [] : ['caps'] };
}

export const matchingKey = (m: Matching): string =>
  [...DIFFERENCES.filter((x) => !forgives(m, x.id)).map((x) => x.id), '@', ...[...(m.places || [])].sort()].join(',');

/** Conditions Reddit cannot be asked for, checked on this device. */
export interface SearchLimits {
  minScore?: number;
  maxScore?: number;
  minComments?: number;
  maxComments?: number;
  /** Seconds since 1970. */
  after?: number;
  before?: number;
}

/** Reads score:>100, comments:<5k, after:2025-06 or before:2024. False when it is none of these. */
export function readLimit(token: string, limits: SearchLimits): boolean {
  const number = token.match(/^(score|comments):(>=|<=|>|<|=)?(\d+(?:\.\d+)?)(k|m)?$/i);
  if (number) {
    const n = Math.round(Number(number[3]) * ({ k: 1000, m: 1_000_000 }[(number[4] || '').toLowerCase()] ?? 1));
    const what = number[1].toLowerCase() === 'score' ? 'Score' : 'Comments';
    const sign = number[2] || '>=';
    if (sign.startsWith('>') || sign === '=') limits[`min${what}`] = sign === '>' ? n + 1 : n;
    if (sign.startsWith('<') || sign === '=') limits[`max${what}`] = sign === '<' ? n - 1 : n;
    return true;
  }
  const date = token.match(/^(after|before):(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/i);
  if (!date) return false;
  const at = new Date(Number(date[2]), Number(date[3] || 1) - 1, Number(date[4] || 1)).getTime() / 1000;
  limits[date[1].toLowerCase() as 'after' | 'before'] = at;
  return true;
}

export function withinLimits(
  x: { score: number; numComments: number; createdUtc: number },
  l: SearchLimits,
): boolean {
  return (
    x.score >= (l.minScore ?? -Infinity) &&
    x.score <= (l.maxScore ?? Infinity) &&
    x.numComments >= (l.minComments ?? -Infinity) &&
    x.numComments <= (l.maxComments ?? Infinity) &&
    x.createdUtc >= (l.after ?? -Infinity) &&
    x.createdUtc < (l.before ?? Infinity)
  );
}
