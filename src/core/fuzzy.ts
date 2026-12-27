/**
 * Loose spelling: "omniman", "omni man" and "Omni-Man" are the same word, and a slip of the finger
 * still finds it. Everything here works on plain text, so posts, communities and people share it.
 */

/** Only letters and digits, in lower case and without accents: "Omni-Man" is "omniman". */
export function squash(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** Words that rarely are half of a name. "This is land" is not about an island. */
const FILLER = new Set(
  'a an and any are as at be but by can do for from go had has he her here him his i if in is it its me my no nor not now of on one or our she so some that the their them then they this to us was we were who will with you your'.split(' '),
);

const plainLetters = (text: string) =>
  /[^\x00-\x7f]/.test(text) ? text.normalize('NFD').replace(/\p{M}/gu, '') : text;

const splitFits = (parts: string[]) => parts.every((p) => !FILLER.has(p));

/** A shorter word has too many neighbours for its spelling to be stretched. */
const MIN_LOOSE = 4;

const looseRegexes = new Map<string, RegExp>();

/** Finds the letters of a word in a row, with at most a space, dash or the like in between. */
function looseRegex(letters: string): RegExp {
  let re = looseRegexes.get(letters);
  if (!re) {
    if (looseRegexes.size > 300) looseRegexes.clear();
    const body = Array.from(letters).join('[^\\p{L}\\p{N}\\n]{0,2}');
    re = new RegExp(`(?:^|[^\\p{L}\\p{N}])(${body})(\\p{L}*)`, 'giu');
    looseRegexes.set(letters, re);
  }
  re.lastIndex = 0;
  return re;
}

/**
 * How a text spells a word with other spaces or dashes, or null. "omniman" gives "Omni-Man".
 * `whole` wants the word to end there too (a plural is fine); otherwise the start is enough.
 */
export function otherSpelling(text: string, word: string, whole = false): string | null {
  const letters = squash(word);
  if (letters.length < MIN_LOOSE) return null;
  const re = looseRegex(letters);
  const plain = plainLetters(text);
  for (let m = re.exec(plain); m; m = re.exec(plain)) {
    const parts = m[1].toLowerCase().split(/[^\p{L}\p{N}]+/u);
    if ((!whole || /^(?:s|es)?$/i.test(m[2])) && splitFits(parts)) return m[1];
    re.lastIndex = m.index + 1;
  }
  return null;
}

/** For filtering what is already loaded: part of a word is enough, and so is another spelling. */
export function containsLoosely(text: string, word: string): boolean {
  return text.toLowerCase().includes(word.toLowerCase()) || otherSpelling(text, word) !== null;
}

/** Slips forgiven in a word: none in a short one, where one letter makes another word. */
export function typosAllowed(length: number): number {
  return length < 5 ? 0 : length < 9 ? 1 : 2;
}

/**
 * Fewest slips (a wrong, missing, extra or swapped letter) between `find` and `text`, or -1 when it
 * takes more than `max`. With `anywhere`, `find` may sit in the middle of `text`.
 */
export function countTypos(find: string, text: string, max: number, anywhere = false): number {
  if (!anywhere && Math.abs(find.length - text.length) > max) return -1;
  let before: number[] = [];
  let row = Array.from({ length: text.length + 1 }, (_, i) => (anywhere ? 0 : i));
  for (let i = 1; i <= find.length; i += 1) {
    const next = [i];
    let best = i;
    for (let j = 1; j <= text.length; j += 1) {
      const same = find[i - 1] === text[j - 1];
      let v = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && find[i - 1] === text[j - 2] && find[i - 2] === text[j - 1]) v = Math.min(v, before[j - 2] + 1);
      next.push(v);
      if (v < best) best = v;
    }
    if (best > max) return -1;
    before = row;
    row = next;
  }
  const typos = anywhere ? Math.min(...row) : row[text.length];
  return typos <= max ? typos : -1;
}

/** The word of a text that was probably meant, when the search has a slip in it. */
export function nearestWord(text: string, word: string): string | null {
  const letters = squash(word);
  const max = typosAllowed(letters.length);
  if (max === 0) return null;
  const words = text.match(/[\p{L}\p{N}]+/gu) || [];
  let best: { found: string; typos: number } | null = null;
  const look = (found: string) => {
    const other = squash(found);
    // People rarely get the first letter wrong, and "house" is not "mouse"
    if (other[0] !== letters[0]) return;
    const typos = countTypos(letters, other, best ? best.typos - 1 : max);
    if (typos >= 0) best = { found, typos };
  };
  for (let i = 0; i < words.length; i += 1) {
    look(words[i]);
    if (i + 1 < words.length && splitFits([words[i].toLowerCase(), words[i + 1].toLowerCase()])) {
      look(`${words[i]} ${words[i + 1]}`);
    }
  }
  return (best as { found: string; typos: number } | null)?.found ?? null;
}

/** Ways to split a word in two: Reddit files "Omni-Man" under "omni" and "man". */
export function splitsOf(word: string): string[] {
  const w = word.toLowerCase();
  if (!/^\p{L}{5,14}$/u.test(w)) return [];
  const least = w.length < 7 ? 2 : 3;
  const out: string[] = [];
  for (let i = least; i <= w.length - least; i += 1) {
    const parts = [w.slice(0, i), w.slice(i)];
    if (splitFits(parts)) out.push(parts.join(' '));
  }
  return out;
}

/** How well a community or person name fits what was typed, from 0 (not at all) to 4 (the same). */
export function nameFit(name: string, query: string): number {
  const n = squash(name);
  const q = squash(query);
  if (!q) return 0;
  if (n === q) return 4;
  if (n.startsWith(q)) return 3;
  if (n.includes(q)) return 2;
  const max = typosAllowed(q.length);
  if (max === 0) return 0;
  const typos = countTypos(q, n, max, true);
  return typos < 0 ? 0 : 1.5 - typos * 0.4;
}

/** The names that fit, best first. Slips are only forgiven when nothing is spelled as typed. */
export function findNames<T>(items: readonly T[], query: string, nameOf: (item: T) => string): T[] {
  if (!squash(query)) return query.trim() ? [] : [...items];
  const rated = items.map((item) => ({ item, fit: nameFit(nameOf(item), query) })).filter((r) => r.fit > 0);
  const asTyped = rated.filter((r) => r.fit >= 2);
  return (asTyped.length > 0 ? asTyped : rated).sort((a, b) => b.fit - a.fit).map((r) => r.item);
}
