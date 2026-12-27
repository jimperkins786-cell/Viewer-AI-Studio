import { isLeakedText, isUnderageText } from './contentSafety';
import { isKnownWdCharacter, isKnownWdSeries, getWdTagByName } from './wdTagCatalog';

export interface ParsedTitleEntities {
  artists: string[];
  series: string[];
  characters: string[];
  formatHints: string[];
  /** Entities confirmed against the known WD character/series/tag catalog. */
  verified: string[];
}

/** Bracket/paren tokens that are metadata noise, NOT artists, series, or characters. */
const NOISE_BRACKET_RE =
  /^(?:oc|f|m|fm|mf|ff|mm|nsfw|sfw|18\+|21\+|original|uncensored|censored|english|eng|jp|jpn|translated|tl|raw|hd|4k|uhd|sound|audio|muted|silent|no sound|with sound|wip|sketch|commission|comm|patreon|fanbox|gumroad|subscribestar|request|repost|source|x-post|crosspost|meta|discussion|help|sauce|full|part\s*\d+|ch(?:apter)?\.?\s*\d+|page\s*\d+|p\.?\s*\d+|\d+\s*\/\s*\d+|\d+p|\d+fps|\d{3,4}\s*x\s*\d{3,4}|ai|ai generated|self|my art|me|oc art)$/i;

const FORMAT_HINTS: Record<string, string> = {
  sfm: 'sfm',
  'source filmmaker': 'sfm',
  blender: 'blender',
  '3d': '3d',
  '3d animation': '3d',
  cgi: '3d',
  daz3d: '3d',
  koikatsu: '3d',
  mmd: '3d',
  comic: 'comic',
  comics: 'comic',
  '4koma': '4koma',
  manga: 'comic',
  doujinshi: 'comic',
  doujin: 'comic',
  animation: 'animated',
  animated: 'animated',
  hentai: 'hentai',
  western: 'western',
  furry: 'furry',
};

function cleanEntity(raw: string): string {
  return String(raw || '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[-–—:,\s]+|[-–—:,\s]+$/g, '')
    .trim();
}

function isSafeEntity(s: string): boolean {
  if (!s || s.length < 2 || s.length > 56) return false;
  if (/^\d+$/.test(s)) return false;
  if (NOISE_BRACKET_RE.test(s)) return false;
  if (isUnderageText(s) || isLeakedText(s)) return false;
  return true;
}

/**
 * Extracts artists, series, characters, and format hints from common drawn/3D title conventions:
 * - "Title (Series) [Artist]"
 * - "[Artist] Character (Series)"
 * - "[Circle (Artist)] Title (Series)"
 * - "Character from Series by Artist"
 * - "Title [SFM] (Overwatch) by ArtistName"
 *
 * Verifies extracted names against the WD character/series/tag catalog when possible.
 */
export function parseArtworkTitle(title: string): ParsedTitleEntities {
  const artists = new Set<string>();
  const series = new Set<string>();
  const characters = new Set<string>();
  const formatHints = new Set<string>();
  const verified = new Set<string>();

  if (!title || typeof title !== 'string' || isUnderageText(title) || isLeakedText(title)) {
    return { artists: [], series: [], characters: [], formatHints: [], verified: [] };
  }

  let remainder = title;

  // 1. Square brackets: [Artist] or [Circle (Artist)] or [SFM]
  remainder = remainder.replace(/\[([^\]]{1,80})\]/g, (_m, inner: string) => {
    const cleaned = cleanEntity(inner);
    const lower = cleaned.toLowerCase();
    if (FORMAT_HINTS[lower]) {
      formatHints.add(FORMAT_HINTS[lower]);
      return ' ';
    }
    if (!isSafeEntity(cleaned)) return ' ';

    // Check [Circle (Artist)] format
    const nested = cleaned.match(/^(.+?)\s*\(([^()]+)\)$/);
    if (nested) {
      const a1 = cleanEntity(nested[2]);
      if (isSafeEntity(a1)) artists.add(a1.toLowerCase());
      return ' ';
    }

    // Check if it is actually a known series or character rather than an artist
    if (isKnownWdSeries(lower)) {
      series.add(lower);
      verified.add(lower);
    } else if (isKnownWdCharacter(lower)) {
      characters.add(lower);
      verified.add(lower);
    } else {
      // Split multi-artist brackets like [ArtistA / ArtistB]
      const parts = cleaned.split(/\s*[/&,]\s*/);
      for (const p of parts) {
        const cp = cleanEntity(p);
        if (isSafeEntity(cp)) artists.add(cp.toLowerCase());
      }
    }
    return ' ';
  });

  // 2. Parentheses: (Series) or (Format)
  remainder = remainder.replace(/\(([^()]{1,80})\)/g, (_m, inner: string) => {
    const cleaned = cleanEntity(inner);
    const lower = cleaned.toLowerCase();
    if (FORMAT_HINTS[lower]) {
      formatHints.add(FORMAT_HINTS[lower]);
      return ' ';
    }
    if (!isSafeEntity(cleaned)) return ' ';

    // Handle "(by Artist)" or "(art by Artist)"
    const byMatch = cleaned.match(/^(?:art\s+)?by\s+(.+)$/i);
    if (byMatch) {
      const artist = cleanEntity(byMatch[1]);
      if (isSafeEntity(artist)) artists.add(artist.toLowerCase());
      return ' ';
    }

    if (isKnownWdCharacter(lower) && !isKnownWdSeries(lower)) {
      characters.add(lower);
      verified.add(lower);
    } else {
      series.add(lower);
      if (isKnownWdSeries(lower) || getWdTagByName(lower)) verified.add(lower);
    }
    return ' ';
  });

  // 3. "by Artist" / "art by Artist" / "drawn by Artist" at end or middle
  remainder = remainder.replace(/(?:^|\s)(?:art|drawn|animated|rendered|made)?\s*by\s+@?([a-z0-9_.\- ]{2,36})(?=$|\s*[|–—-])/gi, (_m, name: string) => {
    const artist = cleanEntity(name);
    if (isSafeEntity(artist) && artist.split(/\s+/).length <= 3) {
      artists.add(artist.toLowerCase());
    }
    return ' ';
  });

  // 4. "Character from Series" in remaining text
  const fromMatch = remainder.match(/^([^|–—-]{2,45}?)\s+from\s+([^|–—-]{2,45})$/i);
  if (fromMatch) {
    const cName = cleanEntity(fromMatch[1]).toLowerCase();
    const sName = cleanEntity(fromMatch[2]).toLowerCase();
    if (isSafeEntity(cName)) {
      characters.add(cName);
      if (isKnownWdCharacter(cName)) verified.add(cName);
    }
    if (isSafeEntity(sName)) {
      series.add(sName);
      if (isKnownWdSeries(sName)) verified.add(sName);
    }
  } else {
    // 5. Check remaining clean phrases against known WD characters and series
    const segments = remainder
      .split(/[|–—,:;/&+]+|\s+-\s+|\s+x\s+/i)
      .map(cleanEntity)
      .filter(isSafeEntity);

    for (const seg of segments) {
      const lower = seg.toLowerCase();
      if (FORMAT_HINTS[lower]) {
        formatHints.add(FORMAT_HINTS[lower]);
        continue;
      }
      if (isKnownWdCharacter(lower)) {
        characters.add(lower);
        verified.add(lower);
        continue;
      }
      // Also check "character (series)" combined match if we already found a series
      for (const s of series) {
        const combined = `${lower} (${s})`;
        if (isKnownWdCharacter(combined)) {
          characters.add(lower);
          verified.add(lower);
          break;
        }
      }
      if (isKnownWdSeries(lower)) {
        series.add(lower);
        verified.add(lower);
      }
    }
  }

  return {
    artists: [...artists].slice(0, 3),
    series: [...series].slice(0, 3),
    characters: [...characters].slice(0, 4),
    formatHints: [...formatHints],
    verified: [...verified],
  };
}
