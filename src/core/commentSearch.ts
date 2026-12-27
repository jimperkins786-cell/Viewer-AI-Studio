import { otherSpelling, nearestWord, squash } from './fuzzy';
import { decodeHtmlEntities } from './mediaResolver';
import { normalizeSubKey } from './ranking';
import { fitsCustom, orderSearch, similarWords, stem, type ParsedSearch, type SearchHit, type SearchSort } from './smartSearch';
import { forgives, withinLimits, type Matching } from './searchOptions';
import type { CommentNode, FoundComment, RedditPost, TimeWindow } from './types';

/**
 * Reddit cannot be asked for comments with certain words. So the discussions that fit the search best
 * are read, along with the newest comments of the searched communities, and looked through here.
 */

export interface CommentListAsk {
  /** The newest comments of these communities... */
  subs?: string[];
  /** ...or everything one person wrote. */
  author?: string;
  sort?: SearchSort;
  t?: TimeWindow;
  after?: string | null;
}

export interface CommentListAnswer {
  comments: FoundComment[];
  after: string | null;
}

/** One page of a comment listing. Used by the server and by the Android app, which asks Reddit itself. */
export async function readCommentList(
  ask: CommentListAsk,
  requestJson: (path: string) => Promise<any>,
): Promise<CommentListAnswer> {
  const qs = new URLSearchParams({ limit: '100', raw_json: '1' });
  if (ask.after) qs.set('after', ask.after);
  let path = '';
  const author = (ask.author || '').replace(/^\/?u\//i, '').trim();
  if (author) {
    const sort = ask.sort === 'top' || ask.sort === 'hot' ? ask.sort : 'new';
    qs.set('sort', sort);
    if (sort === 'top') qs.set('t', ask.t || 'all');
    path = `/user/${encodeURIComponent(author)}/comments?${qs}`;
  } else {
    const subs = (ask.subs || []).map(normalizeSubKey).filter(Boolean).slice(0, 45);
    if (subs.length === 0) return { comments: [], after: null };
    path = `/r/${subs.map(encodeURIComponent).join('+')}/comments?${qs}`;
  }
  const data = await requestJson(path);
  const comments: FoundComment[] = [];
  for (const child of data?.data?.children || []) {
    const d = child?.kind === 't1' ? child.data : null;
    if (!d?.body || d.body === '[deleted]' || d.body === '[removed]') continue;
    const postPermalink = String(d.link_permalink || '').replace(/^https?:\/\/[^/]+/i, '') || String(d.permalink || '').replace(/[^/]+\/?$/, '');
    comments.push({
      id: String(d.id),
      fullName: String(d.name || `t1_${d.id}`),
      author: String(d.author || '[deleted]'),
      body: decodeHtmlEntities(String(d.body)),
      score: Number(d.score || 0),
      createdUtc: Number(d.created_utc || 0),
      replies: 0,
      subreddit: String(d.subreddit || ''),
      over18: Boolean(d.over_18),
      postFullName: String(d.link_id || ''),
      postTitle: decodeHtmlEntities(String(d.link_title || '')),
      postPermalink,
    });
  }
  return { comments, after: data?.data?.after || null };
}

/** Every comment of a discussion in one list. */
export function flattenThread(post: RedditPost, nodes: CommentNode[], out: FoundComment[] = []): FoundComment[] {
  for (const c of nodes) {
    if (c.body && c.body !== '[deleted]' && c.body !== '[removed]') {
      out.push({
        id: c.id,
        fullName: c.fullName,
        author: c.author,
        body: c.body,
        score: c.score,
        createdUtc: c.createdUtc,
        replies: c.replies.length + (c.moreCount || 0),
        subreddit: post.subreddit,
        over18: post.over18,
        postFullName: post.fullName,
        postTitle: post.title,
        postPermalink: post.permalink,
      });
    }
    flattenThread(post, c.replies, out);
  }
  return out;
}

const fieldOf = (p: ParsedSearch, name: string, minus = false) =>
  p.fields
    .filter((f) => f.toLowerCase().startsWith(`${minus ? '-' : ''}${name}:`))
    .map((f) => f.slice(f.indexOf(':') + 1).replace(/"/g, '').toLowerCase());

/** Whose comments are asked for, if somebody's. */
export const commentAuthor = (p: ParsedSearch): string | null => fieldOf(p, 'author')[0] || null;

/** The questions that lead to posts worth reading the comments of, best first. */
export function planThreads(p: ParsedSearch, t: TimeWindow): Array<{ q: string; sort: SearchSort; t: TimeWindow; trust: number }> {
  // What is left out or said about the author is meant for the comment, not for its post
  const tail = p.fields.filter((f) => !/^-?author:/i.test(f)).join(' ');
  const terms = [...p.phrases, ...p.words].map((w) => w.replace(/"/g, ''));
  const all = p.custom ? p.raw : terms.join(' ');
  const out = [
    { q: all, sort: 'relevance' as const, t, trust: 1 },
    { q: all, sort: 'comments' as const, t, trust: 0.9 },
  ];
  // The post may be about one of the words while the comments are about both
  if (!p.custom && terms.length > 1) {
    out.push({ q: `(${terms.map((w) => (/\s/.test(w) ? `"${w}"` : w)).join(' OR ')})`, sort: 'comments', t, trust: 0.5 });
  }
  return out.map((x) => ({ ...x, q: [x.q, tail].filter(Boolean).join(' ') })).filter((x) => x.q);
}

const posts = new WeakMap<FoundComment, RedditPost>();
const letters = new WeakMap<FoundComment, string>();

/** A comment in the shape of a post, so both are searched by the same rules. */
function asPost(c: FoundComment): RedditPost {
  let post = posts.get(c);
  if (!post) {
    post = { fullName: c.fullName, title: c.body, selftext: '', subreddit: c.subreddit, author: c.author, over18: c.over18, score: c.score, numComments: c.replies, createdUtc: c.createdUtc } as RedditPost;
    posts.set(c, post);
  }
  return post;
}

function lettersOf(c: FoundComment): string {
  let s = letters.get(c);
  if (s === undefined) letters.set(c, (s = squash(c.body)));
  return s;
}

/** Cheap look at the letters, so the full comparison is only made where it can succeed. */
function mayFit(c: FoundComment, starts: string[][]): boolean {
  const text = lettersOf(c);
  return starts.every((any) => any.some((x) => text.includes(x)));
}

const ENOUGH = 6;
const MOST_FOR_TYPOS = 4000;

/** The comments that fit, in order. Slips are only looked for when hardly anything is spelled as typed. */
export function orderComments(
  comments: Iterable<FoundComment>,
  p: ParsedSearch,
  opts: Matching & { sort: SearchSort; since?: number },
): FoundComment[] {
  const authors = fieldOf(p, 'author');
  const notAuthors = fieldOf(p, 'author', true);
  const { minComments: _a, maxComments: _b, ...limits } = p.limits;
  const all: FoundComment[] = [];
  for (const c of comments) {
    if (c.createdUtc < (opts.since ?? 0)) continue;
    const author = c.author.toLowerCase();
    if (authors.length > 0 && !authors.includes(author)) continue;
    if (notAuthors.includes(author)) continue;
    if (withinLimits({ score: c.score, numComments: c.replies, createdUtc: c.createdUtc }, limits)) all.push(c);
  }
  // A comment has only one place to look in, and naming it makes every word count
  const rules: Matching & { sort: SearchSort } = { exact: opts.exact, strict: opts.strict, places: ['title'], sort: opts.sort };
  const parsed = { ...p, limits: {} };
  const order = (list: FoundComment[]) => {
    const byName = new Map(list.map((c) => [c.fullName, c]));
    const hits: SearchHit[] = list.map((c) => ({ post: asPost(c), rank: 0 }));
    return orderSearch(hits, parsed, rules).map((post) => byName.get(post.fullName) as FoundComment);
  };
  if (p.custom) return order(all.filter((c) => fitsCustom(asPost(c), p, rules)));
  const starts = [...p.phrases, ...p.words].map((w) => {
    const forms = forgives(opts, 'forms') ? [stem(squash(w)), ...similarWords(w).map(stem)] : [squash(w)];
    // Endings change the last letters: "carries" is "carry"
    return forms.map((x) => (x.length > 4 ? x.slice(0, -1) : x)).filter(Boolean);
  }).filter((any) => any.length > 0);
  const found = order(all.filter((c) => mayFit(c, starts)));
  if (found.length >= ENOUGH || !forgives(opts, 'typos') || p.words.length === 0) return found;
  return order(all.slice(0, MOST_FOR_TYPOS));
}

/** How a text spells what was searched for, for marking it. */
export function wordsFound(text: string, p: ParsedSearch): string[] {
  const out = new Set<string>();
  const lower = text.toLowerCase();
  for (const term of [...p.phrases, ...p.words]) {
    const at = lower.indexOf(term.toLowerCase());
    const other = at >= 0 ? text.slice(at, at + term.length) : otherSpelling(text, term, true);
    if (other) {
      out.add(other);
      continue;
    }
    const roots = new Set([stem(term), ...similarWords(term).map(stem)]);
    const form = text.match(/[\p{L}\p{N}'’]+/gu)?.find((w) => roots.has(stem(w))) || nearestWord(text, term);
    if (form) out.add(form);
  }
  return [...out].filter(Boolean);
}

/** The part of a long comment around the first word that was found, cut into marked and plain pieces. */
export function excerptOf(body: string, p: ParsedSearch, length = 360): Array<{ text: string; hit: boolean }> {
  const text = body
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/(?:preview|i)\.redd\.it\/\S+/g, '[picture]')
    .replace(/^\s*(?:&gt;|>|#{1,6}|[*+-])\s+/gm, '')
    .replace(/[*_~`]{2,}|&#x200B;/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const found = wordsFound(text, p).sort((a, b) => b.length - a.length);
  const escaped = found.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = escaped.length > 0 ? new RegExp(`(${escaped.join('|')})`, 'gi') : null;
  const first = re ? Math.max(0, text.search(re)) : 0;
  let from = first > length * 0.6 ? first - Math.round(length * 0.3) : 0;
  if (from > 0) from = text.indexOf(' ', from) + 1;
  let part = text.slice(from, from + length);
  if (from + length < text.length) part = `${part.replace(/\s\S*$/, '')}…`;
  if (from > 0) part = `…${part}`;
  if (!re) return [{ text: part, hit: false }];
  return part.split(re).map((x, i) => ({ text: x, hit: i % 2 === 1 })).filter((x) => x.text);
}
