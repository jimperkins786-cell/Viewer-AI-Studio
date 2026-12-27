import { flairLabel, type FlairOption } from './flairs';

export type FlairMatchReason =
  | 'exact'
  | 'prefix'
  | 'word-prefix'
  | 'tokens'
  | 'acronym'
  | 'synonym'
  | 'typo'
  | 'subsequence'
  | 'sub';

export interface FlairSearchResult {
  option: FlairOption;
  score: number;
  reason: FlairMatchReason;
  /** Character index ranges in `option.label` to highlight. */
  matchedRanges: Array<[number, number]>;
}

/**
 * Bidirectional synonym / abbreviation groups tailored for Reddit flairs.
 * Typing any token in a group helps surface flairs containing related concepts.
 */
const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['oc', 'original', 'original content', 'my work', 'self made', 'homemade'],
  ['photo', 'photos', 'photography', 'pic', 'pics', 'picture', 'pictures', 'image', 'images', 'img', 'snap', 'shot'],
  ['video', 'videos', 'vid', 'vids', 'clip', 'clips', 'footage', 'movie', 'film'],
  ['gif', 'gifs', 'animated', 'animation', 'loop', 'webm', 'mp4'],
  ['art', 'artwork', 'fanart', 'fan art', 'drawing', 'illustration', 'painting', 'sketch', 'digital art'],
  ['comic', 'comics', 'strip', 'webcomic', 'manga', 'cartoon', 'panel'],
  ['discussion', 'discuss', 'disc', 'talk', 'chat', 'debate', 'opinion', 'thought', 'thoughts'],
  ['question', 'questions', 'q', 'ask', 'help', 'advice', 'request', 'support', 'troubleshoot', 'troubleshooting'],
  ['guide', 'guides', 'tutorial', 'tutorials', 'tut', 'howto', 'how to', 'tips', 'tip', 'resource', 'info'],
  ['meme', 'memes', 'humor', 'humour', 'funny', 'joke', 'shitpost', 'satire', 'comedy', 'fluff'],
  ['news', 'article', 'announcement', 'update', 'updates', 'breaking', 'official', 'release'],
  ['review', 'reviews', 'impressions', 'showcase', 'build', 'setup', 'battlestation'],
  ['wip', 'work in progress', 'progress', 'draft', 'beta', 'preview'],
  ['hq', 'hd', '4k', 'uhd', 'high quality', 'high res', 'highres', 'wallpaper'],
  ['nsfw', '18+', 'adult', 'explicit', 'lewd', 'ecchi'],
  ['sfw', 'clean', 'wholesome'],
  ['meta', 'mod', 'moderator', 'announcement', 'psa', 'rule', 'rules'],
  ['cosplay', 'cos', 'costume'],
  ['ama', 'ask me anything', 'qa', 'q&a'],
  ['irl', 'in real life', 'real life'],
  ['diy', 'craft', 'handmade', 'custom', 'project'],
  ['spoiler', 'spoilers', 'leak', 'leaks', 'rumor', 'rumour'],
  ['audio', 'sound', 'music', 'song', 'podcast', 'voice'],
  ['story', 'stories', 'writing', 'text', 'fic', 'fiction', 'lore'],
  ['collection', 'gallery', 'album', 'set', 'pack', 'compilation'],
];

const SYNONYM_MAP = new Map<string, Set<string>>();
for (const group of SYNONYM_GROUPS) {
  for (const term of group) {
    let bucket = SYNONYM_MAP.get(term);
    if (!bucket) {
      bucket = new Set<string>();
      SYNONYM_MAP.set(term, bucket);
    }
    for (const peer of group) {
      if (peer !== term) bucket.add(peer);
    }
  }
}

/** Strips emoji codes, accents, and punctuation into clean lowercase search text. */
export function normalizeSearchText(raw: string): string {
  return flairLabel(raw)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactText(norm: string): string {
  return norm.replace(/\s+/g, '');
}

/** Light English stemmer so "photos" ↔ "photo", "videos" ↔ "video", "discussions" ↔ "discussion". */
function lightStem(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith('ing') && word.length > 5) return word.slice(0, -3);
  if (word.endsWith('es') && word.length > 4 && /(s|x|z|ch|sh)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) return word.slice(0, -1);
  return word;
}

/**
 * Optimal String Alignment (Damerau–Levenshtein) distance with early exit when > maxDist.
 * Handles adjacent character transpositions ("phots" -> "photos", "comcis" -> "comics") as 1 edit.
 */
export function damerauDistance(a: string, b: string, maxDist = 2): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  if (a === b) return 0;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;

  for (let i = 1; i <= m; i += 1) {
    let rowMin = maxDist + 1;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[m][n];
}

function mergeRanges(ranges: Array<[number, number]>): Array<[number, number]> {
  if (ranges.length <= 1) return ranges;
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Array<[number, number]> = [sorted[0]];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = out[out.length - 1];
    const cur = sorted[i];
    if (cur[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], cur[1]);
    } else {
      out.push([cur[0], cur[1]]);
    }
  }
  return out;
}

/** Finds highlight ranges in the original label for a normalized needle. */
function findLabelRanges(label: string, needles: string[]): Array<[number, number]> {
  const lower = label.toLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const needle of needles) {
    if (!needle) continue;
    const idx = lower.indexOf(needle);
    if (idx >= 0) ranges.push([idx, idx + needle.length]);
  }
  return mergeRanges(ranges);
}

/** Ordered subsequence match returning highlight ranges on the original label if matched. */
function subsequenceMatch(label: string, queryCompact: string): { score: number; ranges: Array<[number, number]> } | null {
  if (queryCompact.length < 2) return null;
  const lower = label.toLowerCase();
  const indices: number[] = [];
  let qi = 0;
  let consecutive = 0;
  let wordBoundaryHits = 0;

  for (let i = 0; i < lower.length && qi < queryCompact.length; i += 1) {
    const ch = lower[i];
    if (ch === queryCompact[qi]) {
      if (indices.length > 0 && indices[indices.length - 1] === i - 1) consecutive += 1;
      if (i === 0 || /[^a-z0-9]/.test(lower[i - 1])) wordBoundaryHits += 1;
      indices.push(i);
      qi += 1;
    }
  }
  if (qi < queryCompact.length) return null;

  const span = indices[indices.length - 1] - indices[0] + 1;
  const tightness = queryCompact.length / Math.max(1, span);
  // Reject wildly scattered 2-3 char coincidences across long labels
  if (queryCompact.length >= 3 && tightness < 0.28 && wordBoundaryHits < 2) return null;

  const ranges = mergeRanges(indices.map((idx) => [idx, idx + 1] as [number, number]));
  const score = 36 + tightness * 22 + consecutive * 3 + wordBoundaryHits * 5;
  return { score, ranges };
}

function tokenMatchScore(qToken: string, cTokens: string[], cCompact: string): { score: number; reason: FlairMatchReason } | null {
  const qStem = lightStem(qToken);
  let best: { score: number; reason: FlairMatchReason } | null = null;
  const take = (score: number, reason: FlairMatchReason) => {
    if (!best || score > best.score) best = { score, reason };
  };

  for (const ct of cTokens) {
    const cStem = lightStem(ct);
    if (ct === qToken || cStem === qStem) {
      take(92, 'tokens');
      continue;
    }
    if (ct.startsWith(qToken) || cStem.startsWith(qStem)) {
      take(84, 'word-prefix');
      continue;
    }
    if (qToken.length >= 3 && ct.includes(qToken)) {
      take(72, 'tokens');
      continue;
    }
    // Typo tolerance against candidate word (and prefix of longer candidate word)
    if (qToken.length >= 3) {
      const maxDist = qToken.length >= 7 ? 2 : 1;
      const dist = damerauDistance(qToken, ct, maxDist);
      if (dist <= maxDist) {
        take(dist === 1 ? 66 : 54, 'typo');
        continue;
      }
      if (ct.length > qToken.length + 1) {
        const prefDist = damerauDistance(qToken, ct.slice(0, qToken.length), 1);
        if (prefDist <= 1 && qToken.length >= 4) {
          take(58, 'typo');
          continue;
        }
      }
    }
  }

  // Compound match ("fanart" inside "fan art" compacted)
  if (qToken.length >= 4 && cCompact.includes(qToken)) {
    take(76, 'tokens');
  }

  // Synonym / abbreviation expansion
  const peers = SYNONYM_MAP.get(qToken) || SYNONYM_MAP.get(qStem);
  if (peers) {
    for (const peer of peers) {
      const peerCompact = compactText(peer);
      if (cTokens.some((ct) => ct === peer || lightStem(ct) === lightStem(peer) || ct.startsWith(peer))) {
        take(68, 'synonym');
        break;
      }
      if (peerCompact.length >= 3 && cCompact.includes(peerCompact)) {
        take(64, 'synonym');
        break;
      }
    }
  }

  return best;
}

/**
 * SolidWorks-style intent-aware smart flair search:
 * - Case, emoji, accent, and punctuation insensitive
 * - Multi-word out-of-order tokens + compound words ("fanart" <-> "fan art")
 * - Acronyms / initialisms ("oc" -> "Original Content", "wip" -> "Work In Progress")
 * - Reddit flair synonym expansion ("vid" -> "Video", "pic" -> "Photo", "disc" -> "Discussion")
 * - Typo tolerance via Damerau-Levenshtein distance ("phots" -> "Photos", "comcis" -> "Comics")
 * - Subsequence matching ("origct" -> "Original Content") and subreddit context matching
 */
export function searchFlairs(
  options: readonly FlairOption[],
  rawQuery: string,
  limit?: number,
): FlairSearchResult[] {
  const normQuery = normalizeSearchText(rawQuery);
  if (!normQuery) {
    const all: FlairSearchResult[] = [...options]
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .map((option) => ({
        option,
        score: 100 + Math.log10(option.count + 1) * 5,
        reason: 'exact',
        matchedRanges: [],
      }));
    return typeof limit === 'number' ? all.slice(0, limit) : all;
  }

  const subNeedle = rawQuery.trim().replace(/^\/?r\//i, '').toLowerCase();

  const qCompact = compactText(normQuery);
  const qTokens = normQuery.split(' ').filter(Boolean);
  const results: FlairSearchResult[] = [];

  for (const option of options) {
    const normLabel = normalizeSearchText(option.label);
    const cCompact = compactText(normLabel);
    const cTokens = normLabel.split(' ').filter(Boolean);
    const acronym = cTokens.map((t) => t[0]).join('');

    let bestScore = 0;
    let bestReason: FlairMatchReason = 'tokens';
    let ranges: Array<[number, number]> = [];

    const consider = (score: number, reason: FlairMatchReason, nextRanges: Array<[number, number]> = []) => {
      if (score > bestScore) {
        bestScore = score;
        bestReason = reason;
        ranges = nextRanges;
      }
    };

    // 1. Exact & compound exact
    if (normLabel === normQuery || cCompact === qCompact) {
      consider(120, 'exact', [[0, option.label.length]]);
    } else if (normLabel.startsWith(normQuery) || cCompact.startsWith(qCompact)) {
      // 2. Prefix match
      consider(105, 'prefix', findLabelRanges(option.label, [normQuery, qTokens[0]]));
    } else if (normLabel.includes(normQuery)) {
      // 3. Direct phrase inclusion
      consider(94, 'tokens', findLabelRanges(option.label, [normQuery]));
    }

    // 4. Initialism / acronym match (e.g. "oc" -> "Original Content", "wip" -> "Work In Progress")
    if (acronym.length >= 2 && qCompact.length >= 2 && (acronym === qCompact || acronym.startsWith(qCompact))) {
      consider(acronym === qCompact ? 96 : 82, 'acronym', findLabelRanges(option.label, qTokens));
    }

    // 5. Multi-token intent scoring (handles out-of-order words, stems, typos, synonyms)
    if (qTokens.length > 0) {
      let tokenSum = 0;
      let matchedAll = true;
      let dominantReason: FlairMatchReason = 'tokens';
      const priority: Record<FlairMatchReason, number> = {
        exact: 0,
        prefix: 1,
        'word-prefix': 2,
        tokens: 3,
        acronym: 4,
        synonym: 5,
        typo: 6,
        subsequence: 7,
        sub: 8,
      };
      for (const qt of qTokens) {
        const hit = tokenMatchScore(qt, cTokens, cCompact);
        if (!hit) {
          matchedAll = false;
          break;
        }
        tokenSum += hit.score;
        if (priority[hit.reason] > priority[dominantReason]) dominantReason = hit.reason;
      }
      if (matchedAll) {
        const avg = tokenSum / qTokens.length;
        consider(avg, dominantReason, findLabelRanges(option.label, qTokens));
      }
    }

    // 6. Whole-phrase synonym match (e.g. "original content" -> "OC", "work in progress" -> "WIP")
    const phrasePeers = SYNONYM_MAP.get(normQuery);
    if (phrasePeers) {
      for (const peer of phrasePeers) {
        if (normLabel === peer || cTokens.includes(peer) || cCompact === compactText(peer)) {
          consider(88, 'synonym', findLabelRanges(option.label, [peer]));
          break;
        }
      }
    }

    // 7. Full-string typo tolerance (e.g. "fanrt" -> "Fan Art", "photogrphy" -> "Photography")
    if (bestScore < 65 && qCompact.length >= 4) {
      const maxDist = qCompact.length >= 7 ? 2 : 1;
      const dist = damerauDistance(qCompact, cCompact, maxDist);
      if (dist <= maxDist) {
        consider(dist === 1 ? 68 : 56, 'typo', []);
      }
    }

    // 8. Ordered subsequence match (SolidWorks style: "origct" -> "Original Content")
    if (bestScore < 60) {
      const subseq = subsequenceMatch(option.label, qCompact);
      if (subseq) {
        consider(subseq.score, 'subsequence', subseq.ranges);
      }
    }

    // 9. Subreddit origin match (helpful in multireddits/Home when user searches a sub's name or r/sub)
    if (bestScore < 55 && option.subs && option.subs.length > 0 && subNeedle.length >= 2) {
      const subHit = option.subs.some((s) => {
        const ns = s.toLowerCase();
        return ns === subNeedle || ns.startsWith(subNeedle) || (subNeedle.length >= 3 && ns.includes(subNeedle));
      });
      if (subHit) {
        consider(52, 'sub', []);
      }
    }

    if (bestScore > 0) {
      // Gentle popularity tie-breaker so frequently-used flairs surface first on ties
      const finalScore = bestScore + Math.min(8, Math.log10(option.count + 1) * 3.2);
      results.push({
        option,
        score: finalScore,
        reason: bestReason,
        matchedRanges: ranges,
      });
    }
  }

  const sorted = results.sort(
    (a, b) =>
      b.score - a.score ||
      b.option.count - a.option.count ||
      a.option.label.localeCompare(b.option.label),
  );
  return typeof limit === 'number' ? sorted.slice(0, limit) : sorted;
}
