import { normalizeSubKey } from './ranking';
import type { RedditPost } from './types';

/** One post the user showed an opinion about. Negative weight means they disliked it. */
export interface TasteSignal {
  sub?: string;
  author?: string;
  title?: string;
  over18?: boolean;
  weight: number;
}

/** What someone likes, with every value between -1 and 1 and the strongest first. */
export interface Taste {
  subs: Map<string, number>;
  authors: Map<string, number>;
  words: Map<string, number>;
  /** Words that go together in several liked titles, the most telling first. */
  pairs: Array<[string, string]>;
  /** Share of the liked posts that are NSFW. */
  nsfwShare: number;
  /** Number of liked posts it was made from. */
  size: number;
}

const STOP_WORDS = new Set(
  `the and for are but not you your yours all any can had her hers him his was were one our ours out day get has have how
  its let may new now old see two way who did yes too she he they them their there then than this that these those with from
  what when where which while will would could should been being about after again also because before between both down
  each even few first into just like made make many more most much must never only other over own same some such take
  tell very want well went here i'm it's don't can't didn't isn't i've you're that's what's im ive dont cant
  got getting going really thing things still back good great best time today year years ago post reddit edit part
  during while first second third still finally
  last next yesterday tomorrow week month night morning old big little long full whole part side end start left right
  credit source link comments repost crosspost oc nsfw sfw gif video image pic pics photo album title request help
  anyone someone something everyone think know look looking looks love please thanks thank does doing done around off up
  my me we us it is in on at to of or as if so no an be by do go am a i x vs etc per via`.split(/\s+/),
);

/** The words of a title that say what it is about. */
export function titleWords(title: string): string[] {
  const words = title
    .toLowerCase()
    .replace(/https?:\S+/g, ' ')
    .replace(/[’`]/g, "'")
    .match(/[\p{L}\p{N}][\p{L}\p{N}']*/gu);
  const out = new Set<string>();
  for (const raw of words || []) {
    const w = raw.replace(/'s$|'+$/g, '');
    if (w.length < 3 || w.length > 24 || STOP_WORDS.has(w) || STOP_WORDS.has(raw) || /^\d+[a-z]{0,2}$/.test(w)) continue;
    out.add(w);
  }
  return Array.from(out);
}

const REAL_AUTHOR = /^(?!\[deleted\]$|automoderator$).+/i;

function strongestFirst(totals: Map<string, number>, keep: number): Map<string, number> {
  const list = Array.from(totals).filter(([, w]) => Math.abs(w) > 0.01);
  const max = Math.max(1e-9, ...list.map(([, w]) => Math.abs(w)));
  return new Map(
    list
      // The square root keeps one very busy subreddit from drowning out everything else
      .map(([k, w]): [string, number] => [k, Math.sign(w) * Math.sqrt(Math.abs(w) / max)])
      .sort((a, b) => b[1] - a[1])
      .slice(0, keep),
  );
}

/**
 * `background` is a sample of ordinary titles. A word that is everywhere says little about taste, even when
 * it is in many liked titles.
 */
export function buildTaste(
  signals: TasteSignal[],
  background: string[] = [],
  opts: { minPostsPerWord?: number } = {},
): Taste {
  const subs = new Map<string, number>();
  const authors = new Map<string, number>();
  const words = new Map<string, { weight: number; posts: number; subs: Set<string> }>();
  let nsfw = 0;
  let liked = 0;
  for (const s of signals) {
    const sub = s.sub ? normalizeSubKey(s.sub) : '';
    if (sub) subs.set(sub, (subs.get(sub) || 0) + s.weight);
    if (s.author && REAL_AUTHOR.test(s.author)) {
      const key = s.author.toLowerCase();
      authors.set(key, (authors.get(key) || 0) + s.weight);
    }
    if (!s.title) continue;
    if (s.weight > 0) {
      liked += 1;
      if (s.over18) nsfw += 1;
    }
    for (const w of titleWords(s.title)) {
      const cur = words.get(w) || { weight: 0, posts: 0, subs: new Set<string>() };
      cur.weight += s.weight;
      cur.posts += 1;
      if (sub) cur.subs.add(sub);
      words.set(w, cur);
    }
  }

  const common = new Map<string, number>();
  for (const title of background) for (const w of titleWords(title)) common.set(w, (common.get(w) || 0) + 1);
  const minPosts = opts.minPostsPerWord ?? 2;
  const weighted = new Map<string, number>();
  for (const [w, { weight, posts }] of words) {
    if (posts < minPosts) continue;
    const rarity = Math.log((background.length + 20) / ((common.get(w) || 0) + 2));
    weighted.set(w, weight * Math.max(0.1, rarity));
  }

  const strongWords = strongestFirst(weighted, 60);
  const together = new Map<string, number>();
  for (const s of signals) {
    if (!s.title || s.weight <= 0) continue;
    const known = titleWords(s.title).filter((w) => (strongWords.get(w) || 0) > 0).sort();
    for (let i = 0; i < known.length; i += 1) {
      for (let j = i + 1; j < known.length; j += 1) {
        const key = `${known[i]} ${known[j]}`;
        together.set(key, (together.get(key) || 0) + 1);
      }
    }
  }
  const strength = ([key, n]: [string, number]) => {
    const [a, b] = key.split(' ');
    return Math.sqrt(n) * (strongWords.get(a) || 0) * (strongWords.get(b) || 0);
  };

  return {
    subs: strongestFirst(subs, 80),
    authors: strongestFirst(authors, 80),
    words: strongWords,
    pairs: Array.from(together)
      .filter(([, n]) => n >= minPosts)
      .sort((a, b) => strength(b) - strength(a))
      .slice(0, 40)
      .map(([key]) => key.split(' ') as [string, string]),
    nsfwShare: liked > 0 ? nsfw / liked : 0,
    size: liked,
  };
}

export interface Suggestion {
  post: RedditPost;
  score: number;
  reason: string;
}

/** How well a post fits, and the one thing that speaks for it most. */
export function rateForTaste(
  post: RedditPost,
  taste: Taste,
  seed: RedditPost | null = null,
): { score: number; reason: string } {
  const sub = taste.subs.get(normalizeSubKey(post.subreddit)) || 0;
  const author = taste.authors.get(post.author.toLowerCase()) || 0;
  const hits = titleWords(post.title)
    .map((w): [string, number] => [w, taste.words.get(w) || 0])
    .filter(([, v]) => v !== 0)
    .sort((a, b) => b[1] - a[1]);
  const wordSum = hits.reduce((sum, [, v]) => sum + v, 0);
  // One familiar word says little in a place the user has shown no interest in
  const trust = seed || sub > 0 || author > 0 ? 1 : hits.filter(([, v]) => v > 0).length >= 2 ? 0.8 : 0.3;
  const words = Math.sign(wordSum) * (1 - Math.exp(-Math.abs(wordSum))) * (wordSum > 0 ? trust : 1);
  const quality = Math.min(1, Math.log10(Math.max(1, post.score)) / 4.5) * 0.8 + Math.max(0, post.upvoteRatio - 0.7) * 0.6;

  const parts = [
    { value: author * 1.25, reason: seed ? `Also by u/${post.author}` : `By u/${post.author}, whose posts you like` },
    { value: words * (seed ? 1.4 : 1.05), reason: `Title mentions ${hits.slice(0, 2).map(([w]) => w).join(' and ')}` },
    { value: sub, reason: seed ? `More from r/${post.subreddit}` : `You like posts from r/${post.subreddit}` },
  ];
  if (seed) {
    const sameFlair = Boolean(seed.flairText && seed.flairText === post.flairText);
    parts.push({ value: sameFlair ? 0.7 : 0, reason: `Also tagged ${seed.flairText}` });
  }
  const best = parts.reduce((a, b) => (b.value > a.value ? b : a));
  return {
    score: parts.reduce((sum, p) => sum + p.value, 0) + quality * 0.7 + (seed && seed.mediaKind === post.mediaKind ? 0.25 : 0),
    reason: best.value > 0 ? best.reason : 'Popular right now',
  };
}

/** Best first, but without the same subreddit or creator many times in a row. */
export function arrangeSuggestions(list: Suggestion[], before: RedditPost[] = [], limit = 400): Suggestion[] {
  const left = [...list].sort((a, b) => b.score - a.score);
  const out: Suggestion[] = [];
  const recent = before.slice(-8).map((p) => ({ sub: normalizeSubKey(p.subreddit), author: p.author }));
  while (left.length > 0 && out.length < limit) {
    let best = 0;
    let bestScore = -Infinity;
    // Anything further down starts too far behind to win a place now
    const look = Math.min(left.length, 300);
    for (let i = 0; i < look; i += 1) {
      const { post, score } = left[i];
      const sub = normalizeSubKey(post.subreddit);
      let s = score;
      for (const r of recent) {
        if (r.sub === sub) s -= 0.3;
        if (r.author === post.author) s -= 0.35;
      }
      if (s > bestScore) {
        bestScore = s;
        best = i;
      }
    }
    const [picked] = left.splice(best, 1);
    out.push(picked);
    recent.push({ sub: normalizeSubKey(picked.post.subreddit), author: picked.post.author });
    if (recent.length > 8) recent.shift();
  }
  return out;
}
