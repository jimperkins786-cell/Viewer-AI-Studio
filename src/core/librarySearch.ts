import { containsLoosely } from './fuzzy';
import { parseSearch, similarWords, stem, type ParsedSearch } from './smartSearch';
import type { RedditPost, SavedFolder, UserTagEntry } from './types';

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’]*/gu;

/** Searches posts that are already here by title, creator, subreddit, flair, tag, folder and text. */
export function createLibrarySearch(query: string, folders: SavedFolder[], tags: Record<string, UserTagEntry>): ((post: RedditPost) => boolean) | null {
  const p: ParsedSearch = parseSearch(query.replace(/(^|\s)\/?(u|r)\/(?=\S)/gi, '$1'));
  if (p.words.length === 0 && p.phrases.length === 0 && p.excluded.length === 0) return null;
  const foldersOf = new Map<string, string>();
  for (const f of folders) for (const id of f.postIds) foldersOf.set(id, `${foldersOf.get(id) || ''} ${f.name}`);
  const words = p.words.map((w) => ({
    lower: w.toLowerCase(),
    stem: stem(w.toLowerCase()),
    also: w.length > 2 ? similarWords(w).map((x) => stem(x)) : [],
  }));

  return (post) => {
    const text = `${post.title} ${post.author} ${post.subreddit} ${post.flairText || ''} ${tags[post.author.toLowerCase()]?.label || ''}${foldersOf.get(post.fullName) || ''} ${post.selftext || ''}`;
    const lower = text.toLowerCase();
    if (p.excluded.some((x) => lower.includes(x.toLowerCase()))) return false;
    if (!p.phrases.every((x) => text.includes(x))) return false;
    // Typing "arch" should already find "architecture", so a part of a word is enough
    const rest = words.filter((w) => !containsLoosely(text, w.lower));
    if (rest.length === 0) return true;
    const stems = new Set((lower.match(WORD) || []).map(stem));
    return rest.every((w) => stems.has(w.stem) || w.also.some((x) => stems.has(x)));
  };
}
