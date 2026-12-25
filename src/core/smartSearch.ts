import type { RedditPost, SubredditAbout, TimeWindow } from './types';

/**
 * Reddit answers one question with about 240 posts at most and matches loosely: most of them contain only
 * some of the words. So the same search is asked in several ways at once, and the answers are put together
 * and ordered here by how well they fit.
 *
 * Exact: every word has to be there as it was typed, only capitals may differ.
 * Similar: other forms and words with the same meaning count too.
 * "In quotes": exactly this text, capitals included, in both modes.
 */

export type SearchSort = 'relevance' | 'hot' | 'top' | 'new' | 'comments';

export interface ParsedSearch {
  raw: string;
  /** Loose words, as typed. */
  words: string[];
  /** Quoted parts, as typed. */
  phrases: string[];
  excluded: string[];
  /** Reddit's own operators, such as author:name or flair:"x". Passed on untouched. */
  fields: string[];
  /** Uses OR, AND or brackets, so what counts as a match is for Reddit to say. */
  custom: boolean;
}

export function parseSearch(raw: string): ParsedSearch {
  // Phones type curly quotes
  const text = raw.replace(/[“”„«»]/g, '"').trim();
  const out: ParsedSearch = { raw: text, words: [], phrases: [], excluded: [], fields: [], custom: false };
  if (/[()]|\b(?:OR|AND|NOT)\b/.test(text.replace(/"[^"]*"/g, ''))) out.custom = true;
  for (const tok of text.match(/-?[a-z_]+:(?:"[^"]*"|\S+)|-?"[^"]*"|[^\s"]+/gi) || []) {
    if (/^-?(?:author|flair|flair_name|flair_text|nsfw|over18|self|selftext|site|subreddit|title|url):\S/i.test(tok)) {
      out.fields.push(tok);
      continue;
    }
    const negative = tok.startsWith('-') && tok.length > 1;
    const body = negative ? tok.slice(1) : tok;
    if (body.startsWith('"')) {
      const phrase = body.replace(/"/g, '').trim();
      if (phrase) (negative ? out.excluded : out.phrases).push(phrase);
    } else if (negative) {
      out.excluded.push(body);
    } else {
      const word = body.replace(/^[^\p{L}\p{N}#$@]+|[^\p{L}\p{N}%+#]+$/gu, '');
      if (word && !(out.custom && /^(OR|AND|NOT)$/.test(word))) out.words.push(word);
    }
  }
  return out;
}

const SAME_MEANING = [
  'porn nsfw rule34 r34 hentai xxx lewd',
  'nude naked nudes',
  'sexy hot',
  'boobs tits breasts boobies',
  'ass butt booty',
  'blowjob bj oral',
  'girl woman lady',
  'guy man dude',
  'couple duo pair',
  'gif gifs animation animated',
  'video clip footage',
  'picture photo image pic',
  'art artwork illustration drawing painting fanart',
  'comic webcomic strip manga',
  'cosplay costume',
  'funny hilarious humor',
  'cute adorable',
  'beautiful gorgeous stunning',
  'big large huge',
  'small tiny little',
  'fast quick rapid',
  'cheap budget affordable inexpensive',
  'fix repair',
  'broken busted damaged',
  'build make diy homemade',
  'help advice tips',
  'guide tutorial howto',
  'best top favorite favourite',
  'buy purchase',
  'car vehicle automobile',
  'bike bicycle cycling',
  'motorcycle motorbike',
  'phone smartphone mobile',
  'laptop notebook',
  'computer pc desktop',
  'film movie',
  'show series tv',
  'game videogame gaming',
  'house home',
  'apartment flat',
  'dog puppy doggo',
  'cat kitten kitty',
  'job work career',
  'old vintage retro antique',
  'scary creepy horror',
  'food meal dish',
  'recipe cooking',
  'trip travel vacation holiday',
  'mountain peak',
  'ocean sea',
  'forest woods',
  'color colour',
  'gray grey',
].map((line) => line.split(' '));

/** Words that say the search is for adult posts. Reddit has a much better answer to that than the word. */
const ADULT_WORDS = new Set(['porn', 'nsfw', 'xxx', 'lewd', 'hentai', 'rule34', 'r34', 'smut', 'nude', 'nudes', 'naked', 'sex']);
/** These only say "adult"; the others also describe what kind. */
const ADULT_ONLY = new Set(['porn', 'nsfw', 'xxx', 'lewd', 'smut']);

/** Cuts common English endings, so "shoes" meets "shoe" and "running" meets "run". */
export function stem(word: string): string {
  let w = word.toLowerCase().replace(/'s$|'$/g, '');
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && /(?:ss|sh|ch|x|z)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  if (/([bdgmnprt])\1$/.test(w) && w.length > 3) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('y')) w = `${w.slice(0, -1)}i`;
  return w;
}

export function similarWords(word: string): string[] {
  const w = word.toLowerCase();
  const s = stem(w);
  const group = SAME_MEANING.find((g) => g.some((x) => x === w || stem(x) === s));
  return group ? group.filter((x) => x !== w && stem(x) !== s) : [];
}

export interface SearchQuery {
  q: string;
  sort: SearchSort;
  t: TimeWindow;
  /** How much Reddit's own order counts for posts found this way. */
  trust: number;
}

const quote = (s: string) => `"${s.replace(/"/g, '')}"`;
const inTitle = (terms: string[]) => terms.map((t) => `title:${/[^\p{L}\p{N}]/u.test(t) ? quote(t) : t}`).join(' ');

/** The questions to ask Reddit, most useful first. */
export function planSearch(p: ParsedSearch, opts: { exact: boolean; sort: SearchSort; t: TimeWindow }): SearchQuery[] {
  const { sort, t } = opts;
  const tail = [...p.fields, ...p.excluded.map((x) => `-${/\s/.test(x) ? quote(x) : x}`)].join(' ');
  const out: SearchQuery[] = [];
  const add = (q: string, s: SearchSort, trust: number) => {
    const full = [q, tail].filter(Boolean).join(' ').trim();
    if (full && !out.some((x) => x.q === full && x.sort === s)) out.push({ q: full, sort: s, t, trust });
  };
  if (p.custom) {
    out.push({ q: p.raw, sort, t, trust: 1 });
    if (sort !== 'relevance') out.push({ q: p.raw, sort: 'relevance', t, trust: 0.8 });
    return out;
  }
  const quoted = p.phrases.map(quote);
  const terms = [...p.phrases, ...p.words];
  const base = [...quoted, ...p.words].join(' ');
  add(base, 'relevance', 1);
  if (terms.length === 0) {
    if (sort !== 'relevance') add('', sort, 1);
    return out;
  }
  add(inTitle(terms), 'relevance', 0.9);
  if (p.words.length > 1 && p.phrases.length === 0) add(quote(p.words.join(' ')), 'relevance', 0.9);
  // Loose answers in these orders have little to do with the search, so only the strict form is asked
  add(inTitle(terms), sort === 'relevance' ? 'top' : sort, 0.5);
  if (sort !== 'relevance') add(base, sort, 0.4);
  if (opts.exact) add(inTitle(terms), sort === 'new' ? 'top' : 'new', 0.3);

  if (!opts.exact && p.words.length > 0) {
    const adult = p.words.filter((w) => ADULT_WORDS.has(w.toLowerCase()));
    if (adult.length > 0 && !p.fields.some((f) => /^-?(?:nsfw|over18):/i.test(f))) {
      const rest = [...p.phrases, ...p.words.filter((w) => !ADULT_ONLY.has(w.toLowerCase()))];
      if (rest.length > 0) {
        add(`${inTitle(rest)} nsfw:yes`, 'relevance', 0.9);
        add(`${inTitle(rest)} nsfw:yes`, sort === 'relevance' ? 'top' : sort, 0.6);
      }
    }
    let extra = 0;
    for (const w of p.words) {
      for (const other of similarWords(w).slice(0, adult.includes(w) ? 1 : 2)) {
        if (extra >= 3) break;
        extra += 1;
        add([...quoted, ...p.words.map((x) => (x === w ? other : x))].join(' '), 'relevance', 0.6);
      }
    }
  }
  return out.slice(0, 9);
}

interface Haystack {
  title: string;
  titleWords: Set<string>;
  titleStems: Set<string>;
  text: string;
  textWords: Set<string>;
  textStems: Set<string>;
  sub: string;
}

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’]*/gu;
const haystacks = new WeakMap<RedditPost, Haystack>();

function wordsOf(text: string): string[] {
  const out: string[] = [];
  for (const w of text.toLowerCase().match(WORD) || []) {
    const plain = w.replace(/’/g, "'");
    out.push(plain);
    if (plain.endsWith("'s")) out.push(plain.slice(0, -2));
  }
  return out;
}

function haystackOf(post: RedditPost): Haystack {
  let h = haystacks.get(post);
  if (!h) {
    const title = wordsOf(`${post.title} ${post.flairText || ''}`);
    const text = wordsOf(post.selftext || '');
    h = {
      title: `${post.title} ${post.flairText || ''}`,
      titleWords: new Set(title),
      titleStems: new Set(title.map(stem)),
      text: post.selftext || '',
      textWords: new Set(text),
      textStems: new Set(text.map(stem)),
      sub: post.subreddit.toLowerCase(),
    };
    haystacks.set(post, h);
  }
  return h;
}

/** The parts of a typed word that a title would be split into: "wi-fi" is "wi" and "fi". */
function pieces(word: string): string[] {
  return (word.toLowerCase().match(WORD) || []).map((w) => w.replace(/’/g, "'"));
}

const hasPhrase = (h: Haystack, phrase: string, fold: boolean): boolean => {
  const find = fold ? phrase.toLowerCase() : phrase;
  return [h.title, h.text].some((source) => {
    const text = fold ? source.toLowerCase() : source;
    for (let i = text.indexOf(find); i >= 0; i = text.indexOf(find, i + 1)) {
      const before = text[i - 1];
      const after = text[i + find.length];
      const edge = (c: string | undefined) => !c || !/[\p{L}\p{N}]/u.test(c);
      if (edge(before) && edge(after)) return true;
    }
    return false;
  });
};

function excludedBy(h: Haystack, p: ParsedSearch): boolean {
  return p.excluded.some((x) => hasPhrase(h, x, true));
}

/** Contains everything that was asked for, spelled that way. Quoted parts must match capitals as well. */
export function matchesExactly(post: RedditPost, p: ParsedSearch, foldQuotes = false): boolean {
  const h = haystackOf(post);
  if (excludedBy(h, p)) return false;
  if (!p.phrases.every((x) => hasPhrase(h, x, foldQuotes))) return false;
  if (p.custom) return true;
  return p.words.every((w) => {
    const parts = pieces(w);
    return parts.length === 0 || parts.every((x) => h.titleWords.has(x) || h.textWords.has(x));
  });
}

/** 0 when the post has nothing to do with the search, about 1.5 when everything is in its title. */
export function fit(post: RedditPost, p: ParsedSearch): number {
  const h = haystackOf(post);
  if (p.words.length === 0) return p.phrases.length > 0 && p.phrases.some((x) => h.title.includes(x)) ? 1.3 : 1;
  let sum = 0;
  for (const word of p.words) {
    const parts = pieces(word);
    if (parts.length === 0) continue;
    const s = parts.map(stem);
    const lower = word.toLowerCase();
    if (parts.every((x) => h.titleWords.has(x))) sum += 1;
    else if (s.every((x) => h.titleStems.has(x))) sum += 0.9;
    else if (ADULT_ONLY.has(lower) && post.over18) sum += 0.85;
    else if (similarWords(word).some((x) => h.titleStems.has(stem(x)))) sum += 0.7;
    else if (lower.length > 3 && h.sub.includes(stem(lower))) sum += 0.7;
    else if (parts.every((x) => h.textWords.has(x))) sum += 0.6;
    else if (s.every((x) => h.textStems.has(x))) sum += 0.5;
  }
  let score = sum / p.words.length;
  if (p.words.length > 1) {
    const phrase = p.words.join(' ').toLowerCase();
    if (h.title.toLowerCase().includes(phrase)) score += 0.45;
    else if (h.text.toLowerCase().includes(phrase)) score += 0.15;
    // Having every word is worth much more than having most of them
    if (sum >= p.words.length * 0.7) score += 0.25;
  }
  return score;
}

export interface SearchHit {
  post: RedditPost;
  /** Best place in any of Reddit's answers, 0 (first) to 1, times how much that answer is trusted. */
  rank: number;
}

/** Everything found so far, by post name. */
export type SearchPool = Map<string, SearchHit>;

export function addToPool(pool: SearchPool, posts: RedditPost[], query: SearchQuery, offset = 0): void {
  posts.forEach((post, i) => {
    const rank = query.trust * (1 - Math.min(1, (offset + i) / 250));
    const known = pool.get(post.fullName);
    if (!known) pool.set(post.fullName, { post, rank });
    // Being in several answers counts a little by itself
    else known.rank = Math.min(1.2, Math.max(known.rank, rank) + 0.08);
  });
}

export function orderSearch(
  hits: SearchHit[],
  p: ParsedSearch,
  opts: { exact: boolean; sort: SearchSort },
): RedditPost[] {
  const rated: Array<{ post: RedditPost; f: number; rank: number }> = [];
  for (const { post, rank } of hits) {
    if (excludedBy(haystackOf(post), p)) continue;
    if (opts.exact || p.phrases.length > 0) {
      if (!matchesExactly(post, opts.exact ? p : { ...p, words: [] })) continue;
    }
    const f = p.custom ? 1 : fit(post, p);
    // Without any of the words only Reddit's first few are likely to be about the same thing
    if (f < 0.3 && rank < 0.9) continue;
    // A list by date or score is only useful when everything in it fits
    if (opts.sort !== 'relevance' && !p.custom && p.words.length > 1 && f < 0.6) continue;
    rated.push({ post, f, rank });
  }
  const now = Date.now() / 1000;
  const key = (r: { post: RedditPost; f: number; rank: number }): number => {
    if (opts.sort === 'new') return r.post.createdUtc;
    if (opts.sort === 'top') return r.post.score;
    if (opts.sort === 'comments') return r.post.numComments;
    if (opts.sort === 'hot') {
      return Math.log10(Math.max(1, r.post.score)) + (r.post.createdUtc - now) / 45000;
    }
    return r.f + r.rank * 0.45 + Math.min(1, Math.log10(Math.max(1, r.post.score)) / 5) * 0.3;
  };
  return rated
    .map((r) => ({ post: r.post, k: key(r) }))
    .sort((a, b) => b.k - a.k)
    .map((r) => r.post);
}

/** Posts that differ from a quoted search only in their capitals. */
export function countOtherCapitals(hits: SearchHit[], p: ParsedSearch): number {
  if (p.phrases.length === 0) return 0;
  const scope = { ...p, words: [] };
  return hits.filter(({ post }) => matchesExactly(post, scope, true) && !matchesExactly(post, scope)).length;
}

/** Communities named like the search first, then by how well they fit and how big they are. */
export function orderCommunities(subs: SubredditAbout[], p: ParsedSearch): SubredditAbout[] {
  const words = [...p.phrases, ...p.words].map((w) => w.toLowerCase());
  if (words.length === 0) return subs;
  const compact = words.join('').replace(/[^\p{L}\p{N}]/gu, '');
  const rate = (s: SubredditAbout, i: number) => {
    const name = s.name.toLowerCase().replace(/_/g, '');
    const about = `${s.title} ${s.publicDescription}`.toLowerCase();
    const inName = words.filter((w) => name.includes(stem(w))).length / words.length;
    const inAbout = words.filter((w) => about.includes(stem(w))).length / words.length;
    return (
      (name === compact ? 4 : name.startsWith(compact) ? 1.5 : 0) + inName * 2 + inAbout +
      Math.min(1, Math.log10(Math.max(1, s.subscribers)) / 7) * 0.8 - i / 400
    );
  };
  return subs
    .map((s, i) => ({ s, k: rate(s, i) }))
    .sort((a, b) => b.k - a.k)
    .map((x) => x.s);
}
