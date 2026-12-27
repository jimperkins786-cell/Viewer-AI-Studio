import { nameFit, nearestWord, otherSpelling, splitsOf, squash } from './fuzzy';
import {
  forgives,
  onlyAsTyped,
  PLACES,
  readLimit,
  withinLimits,
  type Matching,
  type SearchLimits,
  type SearchPlace,
} from './searchOptions';
import type { RedditPost, SubredditAbout, TimeWindow } from './types';

/**
 * Reddit answers one question with about 240 posts at most and matches loosely: most of them contain only
 * some of the words. So the same search is asked in several ways at once, and the answers are put together
 * and ordered here by how well they fit.
 *
 * Exact: every word has to be there as it was typed, only capitals may differ.
 * Fuzzy (the default): other spellings ("omniman" is "Omni-Man"), other forms, words with the same
 * meaning and small slips count too, but whatever is spelled as typed comes first.
 * "In quotes": exactly this text, capitals included, in both modes.
 *
 * What is forgiven can also be chosen one by one, and so can where to look: see searchOptions.ts.
 */

export type SearchSort = 'relevance' | 'hot' | 'top' | 'new' | 'comments';

export interface ParsedSearch {
  raw: string;
  /** Loose words, as typed. */
  words: string[];
  /** Quoted parts, as typed. */
  phrases: string[];
  excluded: string[];
  /** Marked with a plus: has to be there spelled like this, also in a fuzzy search. */
  required: string[];
  /** Checked on this device, because Reddit cannot be asked for them. */
  limits: SearchLimits;
  /** Reddit's own operators, such as author:name or flair:"x". Passed on untouched. */
  fields: string[];
  /** Uses OR, AND or brackets, so what counts as a match is for Reddit to say. */
  custom: boolean;
}

/** Short and natural names for Reddit's own fields. */
const FIELD_NAMES: Record<string, string> = {
  text: 'selftext', body: 'selftext', by: 'author', user: 'author', sub: 'subreddit', community: 'subreddit', domain: 'site', link: 'url',
};
const FIELD = /^-?(?:author|flair|flair_name|flair_text|nsfw|over18|self|selftext|site|subreddit|title|url):\S/i;

function plainField(tok: string): string {
  return tok
    .replace(/^(-?)([a-z]+):/i, (all, minus: string, name: string) => {
      const known = FIELD_NAMES[name.toLowerCase()];
      return known ? `${minus}${known}:` : all;
    })
    .replace(/^(-?(?:author|subreddit):"?)\/?[ur]\//i, '$1');
}

export function parseSearch(raw: string): ParsedSearch {
  // Phones type curly quotes
  const text = raw.replace(/[“”„«»]/g, '"').replace(/ \| /g, ' OR ').trim();
  const out: ParsedSearch = { raw: text, words: [], phrases: [], excluded: [], required: [], limits: {}, fields: [], custom: false };
  if (/[()]|\b(?:OR|AND|NOT)\b/.test(text.replace(/"[^"]*"/g, ''))) out.custom = true;
  const kept: string[] = [];
  for (const typed of text.match(/[-+]?[a-z_]+:(?:"[^"]*"|\S+)|[-+]?"[^"]*"|[^\s"]+/gi) || []) {
    const plus = /^\+["\p{L}\p{N}]/u.test(typed);
    const tok = plainField(plus ? typed.slice(1) : typed);
    if (readLimit(tok, out.limits)) continue;
    kept.push(tok);
    if (FIELD.test(tok)) {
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
      if (!word || (out.custom && /^(OR|AND|NOT)$/.test(word))) continue;
      out.words.push(word);
      if (plus) out.required.push(word);
    }
  }
  out.raw = kept.join(' ');
  return out;
}

const SAME_MEANING = [
  'porn nsfw rule34 r34 hentai xxx lewd',
  'nude naked nudes',
  'sexy hot',
  'boobs tits breasts boobies',
  'ass butt booty',
  'blowjob bj oral',
  'cuck cuckold cucking cucked cucks cuckolding cuckoldry ntr',
  'bbc blacked',
  'threesome ffm mmf',
  'lesbian yuri',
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
const inField = (field: string, terms: string[]) =>
  terms.map((t) => `${field}:${/[^\p{L}\p{N}]/u.test(t) ? quote(t) : t}`).join(' ');
const inTitle = (terms: string[]) => inField('title', terms);

/** A word with its other spellings, as Reddit takes them: omniman OR "omni man". */
export function spellings(word: string): string[] {
  if (/[^\p{L}\p{N}]/u.test(word)) {
    const joined = squash(word);
    return joined.length > 3 && /^[\p{L}\p{N}]+(?:[-_.'’][\p{L}\p{N}]+)+$/u.test(word) ? [word, joined] : [word];
  }
  return [word, ...splitsOf(word).map(quote)];
}

/** One question for every way the search could be spelled, or null when there is only one. */
function looseSpelling(p: ParsedSearch, field = 'title', fuzzyRequired = false): { text: string; title: string } | null {
  // Reddit reads 512 characters at most, so only the longest word is taken apart in a long search
  const longest = [...p.words].sort((a, b) => b.length - a.length)[0];
  const groups = p.words.map((w) =>
    (!fuzzyRequired && p.required.includes(w)) || (p.words.length > 2 && w !== longest) ? [w] : spellings(w),
  );
  const any = (group: string[]) => (group.length > 1 ? `(${group.join(' OR ')})` : group[0]);
  const ways = [groups.map(any).join(' ')];
  // "spider man" or "lana rhoades" is also written as one word
  for (let i = 0; i + 1 < p.words.length && i < 3; i += 1) {
    if (![p.words[i], p.words[i + 1]].every((w) => /^\p{L}{3,}$/u.test(w))) continue;
    ways.push([...p.words.slice(0, i), p.words[i] + p.words[i + 1], ...p.words.slice(i + 2)].join(' '));
  }
  if (ways.length === 1 && groups.every((g) => g.length === 1)) return null;
  const quoted = p.phrases.map(quote);
  const text = ways.length > 1 ? `(${ways.map((w) => (w.includes(' ') ? `(${w})` : w)).join(' OR ')})` : ways[0];
  const title = [...quoted.map((x) => `${field}:${x}`), ...groups.map((g) => (g.length > 1 ? `${field}:${any(g)}` : inField(field, g)))].join(' ');
  return { text: [...quoted, text].join(' '), title };
}

export type SearchMediaHint = 'media' | 'video' | 'photo' | 'gallery';

const VIDEO_SITES_CLAUSE = '(site:redgifs.com OR site:v.redd.it OR site:imgur.com OR site:streamable.com)';

/** Builds a combined OR query covering word variations/synonyms (e.g. cuck -> cuck OR cuckold OR cucking OR cucked). */
function buildVariationOrQuery(p: ParsedSearch): string | null {
  if (p.words.length === 0) return null;
  let expanded = false;
  const parts = p.words.map((w) => {
    const lower = w.toLowerCase();
    const s = stem(lower);
    const group = SAME_MEANING.find((g) => g.some((x) => x === lower || stem(x) === s));
    if (!group) return w;
    // Include morphological forms too (cucking, cucked, cuckold) because Reddit's search index does not always stem them
    const forms = group.filter((x) => x !== lower).slice(0, 4);
    if (forms.length === 0) return w;
    expanded = true;
    return `(${[w, ...forms].join(' OR ')})`;
  });
  if (!expanded) return null;
  const joined = [...p.phrases.map(quote), ...parts].join(' ');
  return joined.length < 420 ? joined : null;
}

/** The questions to ask Reddit, most useful first. */
export function planSearch(
  p: ParsedSearch,
  opts: Matching & { sort: SearchSort; t: TimeWindow; mediaHint?: SearchMediaHint },
): SearchQuery[] {
  const { sort, t, mediaHint } = opts;
  const places = PLACES.filter((x) => opts.places?.includes(x.id));
  const tail = [...p.fields, ...p.excluded.map((x) => `-${/\s/.test(x) ? quote(x) : x}`)].join(' ');
  const hasSelfField = p.fields.some((f) => /^-?self:/i.test(f));
  const out: SearchQuery[] = [];
  const add = (q: string, s: SearchSort, trust: number) => {
    const full = [q, tail].filter(Boolean).join(' ').trim();
    if (full && !out.some((x) => x.q === full && x.sort === s)) out.push({ q: full, sort: s, t, trust });
  };
  if (p.custom) {
    // Brackets hold for a field as well: title:(cat OR dog)
    const ways = places.length > 0 && p.fields.length === 0 ? places.map((x) => `${x.field}:(${p.raw})`) : [p.raw];
    for (const q of ways) out.push({ q, sort, t, trust: 1 });
    if (sort !== 'relevance') for (const q of ways) out.push({ q, sort: 'relevance', t, trust: 0.8 });
    return out;
  }
  const quoted = p.phrases.map(quote);
  const terms = [...p.phrases, ...p.words];
  const base = [...quoted, ...p.words].join(' ');
  const fuzzy = !onlyAsTyped(opts);
  const varOr = fuzzy && forgives(opts, 'forms') ? buildVariationOrQuery(p) : null;

  if (places.length > 0 && terms.length > 0) {
    for (const { field } of places) {
      const spelled = forgives(opts, 'marks') ? looseSpelling(p, field, fuzzy) : null;
      const strict = inField(field, terms);
      add(strict, 'relevance', 1);
      if (spelled && spelled.title.length < 400) add(spelled.title, 'relevance', 0.95);
      add(spelled && spelled.title.length < 400 ? spelled.title : strict, sort === 'relevance' ? 'top' : sort, 0.6);
    }
    // One word may be in the title and the other in the text. Also finds other forms of the words
    if (places.length > 1 || forgives(opts, 'forms')) add(base, 'relevance', 0.6);
    return out.slice(0, 10);
  }
  // Only conditions checked here, so everything is asked for
  if (terms.length === 0 && !tail) {
    if (Object.keys(p.limits).length > 0) add('(self:yes OR self:no)', sort === 'relevance' ? 'top' : sort, 1);
    return out;
  }

  // When a non-text media filter is active (e.g. Videos / Photos / All media), ask Reddit directly
  // for non-self media posts first so text RP/discussion threads never drown out the results.
  if (mediaHint && !hasSelfField && terms.length > 0) {
    const mediaBase = varOr || base;
    if (mediaHint === 'video') {
      add(`${mediaBase} self:no ${VIDEO_SITES_CLAUSE}`, 'relevance', 1);
      add(`${mediaBase} self:no`, 'relevance', 0.98);
      add(`${mediaBase} self:no`, sort === 'relevance' ? 'top' : sort, 0.85);
    } else {
      add(`${mediaBase} self:no`, 'relevance', 1);
      add(`${mediaBase} self:no`, sort === 'relevance' ? 'top' : sort, 0.85);
    }
  }

  add(base, 'relevance', 1);
  const loose = forgives(opts, 'marks') ? looseSpelling(p, 'title', fuzzy) : null;
  if (loose && loose.text.length < 400) add(loose.text, 'relevance', 0.95);
  if (varOr) {
    add(varOr, 'relevance', 0.94);
    add(varOr, sort === 'relevance' ? 'top' : sort, 0.72);
  }
  if (terms.length === 0) {
    if (sort !== 'relevance') add('', sort, 1);
    return out;
  }
  add(inTitle(terms), 'relevance', 0.9);
  if (p.words.length > 1 && p.phrases.length === 0) add(quote(p.words.join(' ')), 'relevance', 0.9);
  // Loose answers in these orders have little to do with the search, so only the strict form is asked
  add(loose && loose.title.length < 400 ? loose.title : inTitle(terms), sort === 'relevance' ? 'top' : sort, 0.5);
  if (sort !== 'relevance') add(base, sort, 0.4);
  if (onlyAsTyped(opts)) add(inTitle(terms), sort === 'new' ? 'top' : 'new', 0.3);

  if (forgives(opts, 'forms') && p.words.length > 0) {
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
      if (!fuzzy && p.required.includes(w)) continue;
      for (const other of similarWords(w).slice(0, adult.includes(w) ? 1 : 2)) {
        if (extra >= 3) break;
        extra += 1;
        add([...quoted, ...p.words.map((x) => (x === w ? other : x))].join(' '), 'relevance', 0.6);
      }
    }
  }
  return out.slice(0, 9);
}

/**
 * What was probably meant, going by the titles that came back: Reddit forgives a slip by itself, so
 * "omnimam" brings posts about Omni-Man. Null when the words are fine or nothing stands out.
 */
export function correctedSearch(posts: RedditPost[], p: ParsedSearch): ParsedSearch | null {
  if (p.custom || p.words.length === 0) return null;
  let changed = false;
  const words = p.words.map((word) => {
    if (p.required.includes(word)) return word;
    const counts = new Map<string, number>();
    for (const post of posts) {
      if (wordFit(haystackOf(post), post, word) > 0) return word;
      const found = nearestWord(post.title, word);
      if (found) counts.set(squash(found), (counts.get(squash(found)) || 0) + 1);
    }
    const [best, times] = [...counts].sort((a, b) => b[1] - a[1])[0] || ['', 0];
    if (times < 2) return word;
    changed = true;
    return best;
  });
  return changed ? { ...p, words } : null;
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
const haystacks = new Map<string, WeakMap<RedditPost, Haystack>>();
const straight = (text: string) => text.replace(/’/g, "'");

function wordsOf(text: string): string[] {
  const out: string[] = [];
  for (const w of text.toLowerCase().match(WORD) || []) {
    const plain = w.replace(/’/g, "'");
    out.push(plain);
    if (plain.endsWith("'s")) out.push(plain.slice(0, -2));
  }
  return out;
}

/** The parts of a post that are searched. The first chosen place counts most, like the title does. */
function haystackOf(post: RedditPost, places: readonly SearchPlace[] = []): Haystack {
  const key = places.length === 0 ? '' : [...places].sort().join();
  let kept = haystacks.get(key);
  if (!kept) haystacks.set(key, (kept = new WeakMap()));
  let h = kept.get(post);
  if (!h) {
    const has = (place: SearchPlace) => places.length === 0 ? place !== 'link' : places.includes(place);
    let main = [has('title') && post.title, has('flair') && post.flairText, has('link') && !/^(?:https?:\/\/(?:\w+\.)?reddit\.com)?\/r\//i.test(post.url || '') && post.url]
      .filter(Boolean)
      .join(' ');
    let rest = has('text') ? post.selftext || '' : '';
    if (places.length === 1 && has('text')) [main, rest] = [rest, ''];
    const title = wordsOf(main);
    const text = wordsOf(rest);
    h = {
      title: straight(main),
      titleWords: new Set(title),
      titleStems: new Set(title.map(stem)),
      text: straight(rest),
      textWords: new Set(text),
      textStems: new Set(text.map(stem)),
      sub: places.length === 0 ? post.subreddit.toLowerCase() : '',
    };
    kept.set(post, h);
  }
  return h;
}

/** The parts of a typed word that a title would be split into: "wi-fi" is "wi" and "fi". */
function pieces(word: string): string[] {
  return (word.toLowerCase().match(WORD) || []).map((w) => w.replace(/’/g, "'"));
}

const hasPhrase = (h: Haystack, phrase: string, fold: boolean): boolean => {
  const find = straight(fold ? phrase.toLowerCase() : phrase);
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
export function matchesExactly(post: RedditPost, p: ParsedSearch, foldQuotes = false, m: Matching = { exact: true }): boolean {
  const h = haystackOf(post, m.places);
  if (excludedBy(h, p)) return false;
  if (!p.phrases.every((x) => hasPhrase(h, x, foldQuotes))) return false;
  if (p.custom) return true;
  const fold = forgives(m, 'caps');
  return p.words.every((w) => {
    const parts = pieces(w);
    if (parts.length === 0) return true;
    // "omni-man" as typed is not "man, omni"
    if (!fold || /[^\p{L}\p{N}]/u.test(w)) return hasPhrase(h, w, fold);
    return h.titleWords.has(parts[0]) || h.textWords.has(parts[0]);
  });
}

const FUZZY: Matching = { exact: false };

/** How well one word is met: 1 as typed in the title, less for another spelling, form or place. */
function wordFit(h: Haystack, post: RedditPost, word: string, m: Matching = FUZZY): number {
  const parts = pieces(word);
  const s = parts.map(stem);
  const lower = word.toLowerCase();
  const marks = forgives(m, 'marks');
  const forms = forgives(m, 'forms');
  // Taken apart only when dashes and the like do not matter
  const together = !marks && /[^\p{L}\p{N}]/u.test(word);
  if (together ? hasPhrase({ ...h, text: '' }, word, true) : parts.every((x) => h.titleWords.has(x))) return 1;
  if (marks && otherSpelling(h.title, word, true)) return 0.92;
  if (forms && !together && s.every((x) => h.titleStems.has(x))) return 0.9;
  if (forms && !m.places?.length && ADULT_ONLY.has(lower) && post.over18) return 0.85;
  if (forms && similarWords(word).some((x) => h.titleStems.has(stem(x)))) return 0.7;
  if (forms && lower.length >= 4) {
    for (const tw of h.titleWords) if (tw.startsWith(lower)) return 0.82;
  }
  if (marks && lower.length > 3 && h.sub.includes(stem(squash(lower)))) return 0.7;
  if (together ? hasPhrase(h, word, true) : parts.every((x) => h.textWords.has(x))) return 0.6;
  if (forms && !together && s.every((x) => h.textStems.has(x))) return 0.5;
  if (forms && lower.length >= 4) {
    for (const tw of h.textWords) if (tw.startsWith(lower)) return 0.45;
  }
  // Long stories are only read at the start: what they are about is said there
  return marks && otherSpelling(h.text.slice(0, 1500), word, true) ? 0.5 : 0;
}

/**
 * Checks whether a `+word` required term is present.
 * In Exact mode it requires the exact word; in Fuzzy mode (default) the concept MUST still be present
 * while allowing word forms/compounds (cuck -> cucking/cuckold/cucked/ntr), joined names (LanaRhoades),
 * subreddit names (r/cuckold), and small spelling variations (Rhoades -> Rhodes).
 */
function requiredWordMatches(
  h: Haystack,
  post: RedditPost,
  word: string,
  p: ParsedSearch,
  opts: Matching,
): boolean {
  if (hasPhrase(h, word, true)) return true;
  if (onlyAsTyped(opts)) return false;
  if (wordFit(h, post, word, opts) > 0) return true;
  const lower = word.toLowerCase();
  if (forgives(opts, 'forms') && lower.length >= 4) {
    if (h.sub.includes(lower)) return true;
    for (const tw of h.titleWords) if (tw.startsWith(lower)) return true;
    for (const tw of h.textWords) if (tw.startsWith(lower)) return true;
  }
  if (forgives(opts, 'marks')) {
    const idx = p.words.indexOf(word);
    const pairs = [
      idx > 0 ? squash(p.words[idx - 1] + word) : '',
      idx >= 0 && idx + 1 < p.words.length ? squash(word + p.words[idx + 1]) : '',
    ].filter((j) => j.length > 5);
    for (const joined of pairs) {
      if (
        h.titleWords.has(joined) ||
        h.titleStems.has(stem(joined)) ||
        h.textWords.has(joined) ||
        h.sub.includes(joined)
      ) {
        return true;
      }
    }
  }
  if (forgives(opts, 'typos') && lower.length >= 4 && nearestWord(h.title, word)) return true;
  return false;
}

/** The word is there with these capitals, in whatever spelling the search allows. */
function hasCapitals(h: Haystack, word: string, m: Matching): boolean {
  if (hasPhrase(h, word, false)) return true;
  const letters = (x: string) => x.replace(/[^\p{L}\p{N}]/gu, '');
  const want = letters(word);
  const root = stem(want);
  return [h.title, h.text].some((source) => {
    const words = source.match(/[\p{L}\p{N}]+/gu) || [];
    return words.some((w, i) => {
      if (forgives(m, 'forms') && stem(w) === root && w.slice(0, root.length - 1) === want.slice(0, root.length - 1)) return true;
      if (!forgives(m, 'marks')) return false;
      let joined = w;
      for (let k = i + 1; joined.length < want.length && k < words.length; k += 1) joined += words[k];
      return joined === want;
    });
  });
}

const particular = (m: Matching) => Boolean(m.places?.length || m.strict?.length);

/**
 * 0 when the post has nothing to do with the search, about 1.5 when everything is in its title.
 * `typos` also forgives small slips.
 */
export function fit(post: RedditPost, p: ParsedSearch, typos = false, m: Matching = FUZZY): number {
  const h = haystackOf(post, m.places);
  if (p.words.length === 0) return p.phrases.length > 0 && p.phrases.some((x) => h.title.includes(x)) ? 1.3 : 1;
  let sum = 0;
  const each = p.words.map((word) => (pieces(word).length === 0 ? 0 : wordFit(h, post, word, m)));
  // "spider man" typed as two words, written as one
  for (let i = 0; forgives(m, 'marks') && i + 1 < p.words.length; i += 1) {
    if (Math.min(each[i], each[i + 1]) >= 0.9) continue;
    const joined = squash(p.words[i] + p.words[i + 1]);
    if (joined.length > 5 && (h.titleWords.has(joined) || h.titleStems.has(stem(joined)))) {
      each[i] = Math.max(each[i], 0.9);
      each[i + 1] = Math.max(each[i + 1], 0.9);
    }
  }
  for (let i = 0; i < p.words.length; i += 1) {
    each[i] ||= typos && !p.required.includes(p.words[i]) && nearestWord(h.title, p.words[i]) ? 0.55 : 0;
    // Somebody who picks a place or a spelling wants it kept, for every word
    if (each[i] === 0 && particular(m)) return 0;
    sum += each[i];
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

/** OR, NOT and brackets worked out here, for texts Reddit cannot search. */
export function fitsCustom(post: RedditPost, p: ParsedSearch, m: Matching = FUZZY): boolean {
  const h = haystackOf(post, m.places);
  const tokens = p.raw.match(/-?"[^"]*"|[()]|[^\s"()]+/g) || [];
  let at = 0;
  const one = (): boolean => {
    const tok = tokens[at++];
    if (tok === undefined) return true;
    if (tok === 'NOT') return !one();
    if (tok === '(') {
      const inside = either();
      at += 1; // The closing bracket
      return inside;
    }
    if (tok.startsWith('-') && tok.length > 1) return !hasPhrase(h, tok.slice(1).replace(/"/g, ''), true);
    if (tok.startsWith('"')) return hasPhrase(h, tok.replace(/"/g, ''), false);
    // Fields are about the post, which Reddit has checked
    return FIELD.test(tok) || pieces(tok).length === 0 || wordFit(h, post, tok, m) > 0;
  };
  const both = (): boolean => {
    let ok = one();
    while (at < tokens.length && tokens[at] !== ')' && tokens[at] !== 'OR') {
      if (tokens[at] === 'AND') at += 1;
      ok = one() && ok;
    }
    return ok;
  };
  const either = (): boolean => {
    let ok = both();
    while (tokens[at] === 'OR') {
      at += 1;
      ok = both() || ok;
    }
    return ok;
  };
  return either();
}

export interface SearchHit {
  post: RedditPost;
  /** Best place in any of Reddit's answers, 0 (first) to 1, times how much that answer is trusted. */
  rank: number;
}

/** The words alone, for searching names. */
export function plainWords(p: ParsedSearch, field?: 'author' | 'subreddit'): string {
  const named = field && p.fields.find((f) => f.toLowerCase().startsWith(`${field}:`));
  if (named) return named.slice(field.length + 1).replace(/"/g, '');
  return [...p.phrases, ...p.words].join(' ') || p.raw;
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

const ENOUGH_AS_TYPED = 6;

export function orderSearch(
  hits: SearchHit[],
  p: ParsedSearch,
  opts: Matching & { sort: SearchSort },
): RedditPost[] {
  const exact = onlyAsTyped(opts);
  const rated: Array<{ post: RedditPost; f: number; rank: number }> = [];
  // Slips are only forgiven when hardly anything is spelled as typed, so "house" does not bring horses
  const good = (post: RedditPost) => fit(post, p, false, opts) >= 0.85;
  let asTyped = 0;
  const mayForgive = forgives(opts, 'typos') && forgives(opts, 'caps') && !p.custom;
  if (mayForgive) for (const { post } of hits) if (asTyped < ENOUGH_AS_TYPED && good(post)) asTyped += 1;
  const typos = mayForgive && asTyped < ENOUGH_AS_TYPED;
  for (const { post, rank } of hits) {
    if (!withinLimits(post, p.limits)) continue;
    const h = haystackOf(post, opts.places);
    // Left out means left out, wherever the word is
    if (excludedBy(haystackOf(post), p) || excludedBy(h, p)) continue;
    if (exact || p.phrases.length > 0) {
      if (!matchesExactly(post, exact ? p : { ...p, words: [] }, false, opts)) continue;
    }
    if (!p.custom) {
      if (!p.required.every((w) => requiredWordMatches(h, post, w, p, opts))) continue;
      if (!exact && !forgives(opts, 'caps') && !p.words.every((w) => hasCapitals(h, w, opts))) continue;
    }
    // Reddit has worked out OR and brackets, but it knows nothing of the choices made here
    if (p.custom && (exact || particular(opts)) && !fitsCustom(post, p, opts)) continue;
    const f = p.custom ? 1 : fit(post, p, typos, opts);
    // Without any of the words only Reddit's first few are likely to be about the same thing
    if (f < 0.3 && (rank < 0.9 || particular(opts))) continue;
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

/** Other ways the first posts spell the words that were typed, most common first. For telling the user. */
export function spellingsFound(posts: RedditPost[], p: ParsedSearch, m: Matching = FUZZY): string[] {
  if (p.custom || !forgives(m, 'marks')) return [];
  const counts = new Map<string, number>();
  const words = [...p.words, ...p.words.slice(1).map((w, i) => p.words[i] + w)];
  for (const post of posts.slice(0, 60)) {
    const h = haystackOf(post);
    words.forEach((word, i) => {
      const typed = i < p.words.length;
      if (typed && h.title.toLowerCase().includes(word.toLowerCase())) return;
      const joined = typed ? null : post.title.toLowerCase().match(WORD)?.find((x) => x === word.toLowerCase());
      const found = typed ? otherSpelling(h.title, word, true) || (wordFit(h, post, word) === 0 ? nearestWord(post.title, word) : null) : joined;
      if (found) counts.set(found.toLowerCase(), (counts.get(found.toLowerCase()) || 0) + 1);
    });
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([s]) => s);
}

/** Posts that differ from a quoted search only in their capitals. */
export function countOtherCapitals(hits: SearchHit[], p: ParsedSearch, m: Matching = FUZZY): number {
  if (p.phrases.length === 0) return 0;
  const scope = { ...p, words: [] };
  return hits.filter(({ post }) => matchesExactly(post, scope, true, m) && !matchesExactly(post, scope, false, m)).length;
}

/** Every word is in the name, title or description of the community, spelled that way. */
function communityHasWords(s: SubredditAbout, words: string[]): boolean {
  const name = s.name.toLowerCase();
  const about = ` ${`${s.title} ${s.publicDescription}`.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  // Names are written without spaces, so a part of one is a word too
  return words.every((w) => name.includes(w) || about.includes(` ${w.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `));
}

/** Communities named like the search first, then by how well they fit and how big they are. */
export function orderCommunities(subs: SubredditAbout[], p: ParsedSearch, exact = false): SubredditAbout[] {
  const words = [...p.phrases, ...p.words].map((w) => w.toLowerCase());
  if (words.length === 0) return subs;
  if (p.excluded.length > 0) subs = subs.filter((s) => !p.excluded.some((x) => communityHasWords(s, [x.toLowerCase()])));
  if (exact) subs = subs.filter((s) => communityHasWords(s, words));
  const compact = words.join('').replace(/[^\p{L}\p{N}]/gu, '');
  const rate = (s: SubredditAbout, i: number) => {
    const name = s.name.toLowerCase().replace(/_/g, '');
    const about = `${s.title} ${s.publicDescription}`.toLowerCase();
    const inName = words.filter((w) => name.includes(stem(squash(w)))).length / words.length;
    const near = inName < 1 && !exact ? nameFit(name, compact) : 0;
    const inAbout = words.filter((w) => about.includes(stem(w))).length / words.length;
    return (
      (name === compact ? 4 : name.startsWith(compact) ? 1.5 : near) + inName * 2 + inAbout +
      Math.min(1, Math.log10(Math.max(1, s.subscribers)) / 7) * 0.8 - i / 400
    );
  };
  return subs
    .map((s, i) => ({ s, k: rate(s, i) }))
    .sort((a, b) => b.k - a.k)
    .map((x) => x.s);
}
