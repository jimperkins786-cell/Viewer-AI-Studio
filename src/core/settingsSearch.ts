import { stem } from './smartSearch';

export interface SettingEntry {
  id: string;
  label: string;
  /** Text next to it: an explanation, or the choices it offers. */
  detail: string;
  section: string;
  /** Only mentions it, such as a key in the list of shortcuts. The setting itself goes first. */
  minor?: boolean;
}

export interface SettingMatch<T extends SettingEntry = SettingEntry> {
  entry: T;
  score: number;
  /** Words of the label to mark. */
  marks: string[];
  /** Set when it was found through another word: what was typed, and what it says here. */
  via?: { typed: string; found: string };
}

/** Said as one thing, so read as one word. */
const PHRASES: Array<[RegExp, string]> = [
  [/\b(dark|night|black) (mode|theme)\b/g, 'darkmode'],
  [/\b(light|day|white) (mode|theme)\b/g, 'lightmode'],
  [/\bboss (key|button|cover|screen)\b/g, 'bosskey'],
  [/\b(split|multi) ?(screen|view)\b/g, 'splitscreen'],
  [/\bside by side\b/g, 'splitscreen'],
  [/\bfull ?screen\b/g, 'fullscreen'],
  [/\bauto ?play(s|ing)?\b/g, 'autoplay'],
  [/\bauto ?scroll(s|ing)?\b/g, 'autoscroll'],
  [/\bdouble[ -]?(tap|click)\b/g, 'doubletap'],
  [/\b(left|right)[ -]?hand(ed)?\b/g, '$1 hand'],
  [/\bpass ?(word|code)\b/g, 'password'],
  [/\b18 ?\+/g, 'nsfw'],
  [/\bside buttons?\b/g, 'sidebutton'],
  [/\bfile size\b/g, 'storage'],
];

/** Words that people use for the same thing. A word may be in several groups. */
const GROUPS = [
  'sound audio volume loud loudness noise quiet mute unmute muted silent silence hear speaker music louder quieter',
  'even level normalize normalise balance equal same compress',
  'theme themes color colour colors skin appearance look style accent darkmode lightmode design palette background amoled oled',
  'dark darkmode black night amoled oled midnight',
  'light lightmode white bright day paper sepia',
  'text font size zoom scale bigger larger smaller ui letters tiny big enlarge magnify',
  'nsfw adult porn explicit sensitive mature sexual erotic xxx sfw',
  'blur censor hide obscure cover pixelate',
  'lock pin password security secure protect code passkey fingerprint private privacy',
  'bosskey panic boss hide cover quick emergency decoy discreet work disguise',
  'private privacy incognito secret discreet hidden history track tracking trace',
  'video videos clip clips movie movies gif gifs film media reel reels',
  'image images picture pictures photo photos pic pics media',
  'quality resolution hd 4k 1080p 720p sharpness bitrate definition data saver bandwidth internet slow lag buffer buffering',
  'autoplay play start automatic automatically playback',
  'loop loops repeat replay again looping segment',
  'speed rate fast faster slow slower playback',
  'autoscroll slideshow advance automatic lazy handsfree next',
  'scroll scrolling wheel jump swipe page scrubber timeline seek',
  'swipe gesture gestures touch finger drag flick tap doubletap',
  'mouse click cursor pointer sidebutton button buttons keychron hover move',
  'keyboard shortcut shortcuts hotkey hotkeys key keys keybind keybinding',
  'save saved bookmark bookmarks favorite favourite favorites favourites library collection keep',
  'copy copies download downloads offline backup keep store stored disk local archive deleted',
  'storage space disk size limit gb gigabyte memory cache full room',
  'folder folders collection organize organise sort album playlist',
  'select selection multiple several bulk batch many multi pick checkbox choose',
  'error errors log crash crashes problem problems bug bugs broken fail failed failure issue diagnose report blank',
  'start startup open opening launch boot load loading instantly instant',
  'creator creators user users author authors people follow followed following profile artist model uploader',
  'new count counts badge number unread notification notifications alert alerts update updates news',
  'wall splitscreen tile tiles mosaic simultaneously together',
  'find search lookup query looking filter',
  'mute muted block blocked ban blacklist ignore exclude remove hide filter unwanted keyword keywords',
  'layout view card cards compact list display density spacing grid gallery arrangement columns column',
  'corner corners round rounded radius sharp soft edge edges',
  'comment comments reply replies thread discussion',
  'source sauce origin original where',
  'gallery album comic comics carousel strip manga slides',
  'read seen watched visited duplicate duplicates repeat reposts repost already',
  'stats statistics recap wrapped usage activity numbers history tracking',
  'subreddit subreddits sub subs community communities',
  'random shuffle surprise lucky',
  'related similar suggested suggestions recommend recommended recommendation',
  'vibrate vibration haptic haptics buzz rumble feedback',
  'screen awake sleep dim wake standby timeout off',
  'thumb hand handed handedness left right reach lefty',
  'sync cloud synchronize synchronise devices device phone laptop transfer',
  'account login signin logout signout sign reddit connect',
  'backup export import restore transfer',
  'tag tags note notes label nickname',
  'flair flairs label category',
  'zoom magnify enlarge pinch loupe closer',
  'fit fill crop stretch width height size',
  'preset presets template saved quick',
  'sort sorting order ranking algorithm top hot best',
  'reverse backwards bottom upside oldest',
];
/** The joined words above, the way people write them. */
const WRITTEN: Record<string, string> = {
  darkmode: 'dark mode', lightmode: 'light mode', bosskey: 'boss key', splitscreen: 'side by side', fullscreen: 'full screen',
  doubletap: 'double tap', sidebutton: 'side button', storage: 'storage',
};
const STOP = new Set('a an the my me i of to for in on off at is it and or with how do does turn set setting settings option options enable disable change make when while want can use please stop show'.split(' '));

/** In a sentence these do not mean what they mean in a list of settings. */
const COMMON = new Set('them looks look off on up down again left right show shows other keep full works take takes same new one next start page away people'.split(' '));

const groupsOf = new Map<string, Set<number>>();
GROUPS.forEach((line, i) => {
  for (const w of line.split(' ')) {
    for (const key of new Set([w, stem(w)])) groupsOf.set(key, (groupsOf.get(key) || new Set()).add(i));
  }
});

function words(text: string): string[] {
  let t = text.toLowerCase().replace(/[’']/g, '');
  for (const [from, to] of PHRASES) t = t.replace(from, to);
  return t.match(/[\p{L}\p{N}]+/gu) || [];
}

/** Whether two words are one slip apart: a letter missing, added, wrong or swapped with the next. Two in a long word. */
export function closeSpelling(a: string, b: string): boolean {
  const allowed = Math.min(a.length, b.length) >= 8 ? 2 : Math.min(a.length, b.length) >= 4 ? 1 : 0;
  if (allowed === 0 || Math.abs(a.length - b.length) > allowed || a[0] !== b[0]) return false;
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      let cost = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2] + 1);
      next.push(cost);
    }
    before = row;
    row = next;
  }
  return row[b.length] <= allowed;
}

interface Asked {
  raw: string;
  stem: string;
  groups: Set<number>;
}

function ask(word: string): Asked {
  const own = groupsOf.get(word) || groupsOf.get(stem(word));
  if (own) return { raw: word, stem: stem(word), groups: own };
  // "volme" should still lead to everything about sound, and so should "vol"
  const groups = new Set<number>();
  for (const [known, ids] of groupsOf) {
    if ((word.length >= 3 && known.startsWith(word)) || closeSpelling(word, known)) for (const id of ids) groups.add(id);
  }
  return { raw: word, stem: stem(word), groups };
}

function likeness(asked: Asked, word: string, last: boolean): number {
  if (word === asked.raw) return 1;
  if (stem(word) === asked.stem) return 0.95;
  // While someone is still typing, the start of a word counts nearly as much
  if (word.startsWith(asked.raw) && (last || asked.raw.length >= 3)) return 0.88;
  if (asked.raw.length >= 5 && asked.raw.startsWith(word) && word.length >= 4) return 0.75;
  if (closeSpelling(asked.raw, word)) return 0.72;
  const theirs = COMMON.has(word) ? undefined : groupsOf.get(word) || groupsOf.get(stem(word));
  if (theirs) for (const g of asked.groups) if (theirs.has(g)) return 0.6;
  if (asked.raw.length >= 4 && word.includes(asked.raw)) return 0.55;
  return 0;
}

/** Finds settings by their words, other words for the same thing, and words typed slightly wrong. */
export function searchSettings<T extends SettingEntry>(entries: T[], query: string, max = 12): Array<SettingMatch<T>> {
  const all = words(query);
  const useful = all.filter((w) => !STOP.has(w));
  let asked = (useful.length > 0 ? useful : all).map(ask);
  if (asked.length > 1) {
    // Words that no setting knows say nothing about which one is meant
    const every = new Set(entries.flatMap((e) => words(`${e.label} ${e.detail} ${e.section}`)));
    asked = asked.filter((a, i) => [...every].some((w) => likeness(a, w, i === asked.length - 1) > 0));
  }
  if (asked.length === 0) return [];

  const read = entries.map((entry) => ({
    entry,
    fields: [
      { words: words(entry.label), weight: 1 },
      { words: words(entry.detail), weight: 0.8 },
      { words: words(entry.section), weight: 0.45 },
    ],
  }));
  // In "hide seen posts" it is "seen" that says what is meant: the other two are everywhere
  const rare = asked.map((a, i) => {
    const n = read.filter((e) => e.fields.some((f) => f.words.some((w) => likeness(a, w, i === asked.length - 1) >= 0.88))).length;
    return 1 / Math.sqrt(1 + n);
  });
  const total = rare.reduce((x, y) => x + y, 0);

  const results = read.map(({ entry, fields }): SettingMatch<T> => {
    const marks: string[] = [];
    let via: SettingMatch['via'];
    let sum = 0;
    let missing = 0;
    asked.forEach((a, i) => {
      let best = 0;
      let bestWord = '';
      let bestLike = 0;
      let inLabel = false;
      fields.forEach((f, fi) => {
        for (const w of f.words) {
          const like = likeness(a, w, i === asked.length - 1);
          // Another word for it counts for little when it only appears in an explanation
          const worth = like * f.weight * (fi === 1 && like <= 0.6 ? 0.6 : 1);
          if (worth > best) {
            best = worth;
            bestWord = w;
            bestLike = like;
            inLabel = fi === 0;
          }
        }
      });
      if (best === 0) missing += rare[i];
      else if (inLabel) marks.push(bestWord);
      if (best > 0 && bestLike <= 0.72 && !via) via = { typed: WRITTEN[a.raw] || a.raw, found: WRITTEN[bestWord] || bestWord };
      sum += best * rare[i];
    });
    // A short name that is all about the question goes before a long one that mentions it
    const short = marks.length / Math.max(3, fields[0].words.length);
    return { entry, score: (sum - missing * 0.3) / total + short * 0.12 - (entry.minor ? 0.3 : 0), marks, via };
  });

  const top = Math.max(0, ...results.map((r) => r.score));
  return results
    .filter((r) => r.score > 0.2 && r.score >= top * 0.45)
    .sort((a, b) => b.score - a.score)
    .slice(0, max);
}
