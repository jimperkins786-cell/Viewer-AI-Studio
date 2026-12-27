/**
 * Checked cross-platform tag synonym map across Reddit, RedGIFs, Rule34, and picture taggers.
 * Keeps canonical matching accurate across platforms while translating queries to each site's
 * native vocabulary (e.g. RedGIFs "titty fuck" <-> Rule34/WD "paizuri").
 */

export interface TagSynonymGroup {
  /** Canonical display/matching name (normalized lowercase with spaces). */
  canonical: string;
  /** Preferred Rule34 / Danbooru / WD tag name (underscores or spaces). */
  rule34: string;
  /** Preferred RedGIFs tag name. */
  redgifs: string;
  /** Alternative names mapped to this group. */
  aliases: readonly string[];
}

export const TAG_SYNONYM_GROUPS: readonly TagSynonymGroup[] = [
  {
    canonical: 'paizuri',
    rule34: 'paizuri',
    redgifs: 'titty fuck',
    aliases: ['titty fuck', 'tittyfuck', 'titjob', 'tit job', 'titfuck', 'tit fuck', 'boobjob', 'boob job', 'mammary intercourse'],
  },
  {
    canonical: 'blowjob',
    rule34: 'fellatio',
    redgifs: 'blowjob',
    aliases: ['fellatio', 'oral', 'oral sex', 'cock sucking', 'bj'],
  },
  {
    canonical: 'deepthroat',
    rule34: 'deepthroat',
    redgifs: 'deepthroat',
    aliases: ['deep throat', 'irrumatio', 'throatfuck', 'throat fuck'],
  },
  {
    canonical: 'pussy eating',
    rule34: 'cunnilingus',
    redgifs: 'pussy eating',
    aliases: ['cunnilingus', 'eating out', 'oral female', 'licking pussy'],
  },
  {
    canonical: 'doggystyle',
    rule34: 'doggystyle',
    redgifs: 'doggystyle',
    aliases: ['doggy', 'doggy style', 'from behind', 'sex from behind', 'all fours'],
  },
  {
    canonical: 'cowgirl',
    rule34: 'cowgirl_position',
    redgifs: 'cowgirl',
    aliases: ['cowgirl position', 'girl on top', 'riding', 'woman on top'],
  },
  {
    canonical: 'reverse cowgirl',
    rule34: 'reverse_cowgirl_position',
    redgifs: 'reverse cowgirl',
    aliases: ['reverse cowgirl position', 'reverse riding'],
  },
  {
    canonical: 'missionary',
    rule34: 'missionary',
    redgifs: 'missionary',
    aliases: ['missionary position'],
  },
  {
    canonical: 'anal',
    rule34: 'anal',
    redgifs: 'anal',
    aliases: ['anal sex', 'buttsex', 'butt sex', 'anal penetration'],
  },
  {
    canonical: 'masturbation',
    rule34: 'masturbation',
    redgifs: 'masturbating',
    aliases: ['masturbating', 'female masturbation', 'male masturbation', 'solo masturbation', 'self pleasure'],
  },
  {
    canonical: 'fingering',
    rule34: 'fingering',
    redgifs: 'fingering',
    aliases: ['digital penetration', 'pussy fingering'],
  },
  {
    canonical: 'handjob',
    rule34: 'handjob',
    redgifs: 'handjob',
    aliases: ['hand job', 'hj'],
  },
  {
    canonical: 'footjob',
    rule34: 'footjob',
    redgifs: 'footjob',
    aliases: ['foot job', 'fj'],
  },
  {
    canonical: 'double penetration',
    rule34: 'double_penetration',
    redgifs: 'double penetration',
    aliases: ['dp', 'double vag', 'dvp'],
  },
  {
    canonical: 'threesome',
    rule34: 'threesome',
    redgifs: 'threesome',
    aliases: ['3some', 'ffm', 'mmf', 'ffm threesome', 'mmf threesome', '2girls 1boy', '1girl 2boys'],
  },
  {
    canonical: 'group sex',
    rule34: 'group_sex',
    redgifs: 'orgy',
    aliases: ['orgy', 'gangbang', 'group'],
  },
  {
    canonical: 'lesbian',
    rule34: 'yuri',
    redgifs: 'lesbian',
    aliases: ['yuri', 'girl on girl', 'girls kissing', 'tribbing', 'scissoring', 'sapphic'],
  },
  {
    canonical: 'futanari',
    rule34: 'futanari',
    redgifs: 'futanari',
    aliases: ['futa', 'dickgirl'],
  },
  {
    canonical: 'tentacles',
    rule34: 'tentacles',
    redgifs: 'tentacles',
    aliases: ['tentacle', 'tentacle sex', 'tentai'],
  },
  {
    canonical: 'mind control',
    rule34: 'mind_control',
    redgifs: 'mind control',
    aliases: ['hypnosis', 'hypno', 'brainwashing', 'mind break'],
  },
  {
    canonical: 'bdsm',
    rule34: 'bdsm',
    redgifs: 'bdsm',
    aliases: ['bondage', 'tied up', 'shibari', 'restraints'],
  },
  {
    canonical: 'femdom',
    rule34: 'femdom',
    redgifs: 'femdom',
    aliases: ['female domination', 'dominatrix', 'dominant female'],
  },
  {
    canonical: 'creampie',
    rule34: 'cum_in_pussy',
    redgifs: 'creampie',
    aliases: ['cum in pussy', 'internal cumshot', 'cum inside'],
  },
  {
    canonical: 'facial',
    rule34: 'facial',
    redgifs: 'facial',
    aliases: ['cum on face', 'bukkake'],
  },
  {
    canonical: 'big breasts',
    rule34: 'large_breasts',
    redgifs: 'big tits',
    aliases: ['large breasts', 'big tits', 'huge breasts', 'giant breasts', 'gigantic breasts', 'busty', 'oppai'],
  },
  {
    canonical: 'small breasts',
    rule34: 'small_breasts',
    redgifs: 'small tits',
    aliases: ['small tits', 'flat chest', 'petite breasts'],
  },
  {
    canonical: 'big ass',
    rule34: 'wide_hips',
    redgifs: 'big ass',
    aliases: ['huge ass', 'pawg', 'thick ass', 'wide hips', 'ass'],
  },
  {
    canonical: 'lactation',
    rule34: 'lactation',
    redgifs: 'lactation',
    aliases: ['breast milk', 'milking'],
  },
  {
    canonical: 'breast expansion',
    rule34: 'breast_expansion',
    redgifs: 'breast expansion',
    aliases: ['expanding breasts', 'boob expansion'],
  },
  {
    canonical: '3d',
    rule34: '3d',
    redgifs: '3d',
    aliases: ['3d hentai', '3d animation', '3d porn', 'cgi', 'cg', 'sfm', 'blender', 'source filmmaker', 'daz3d'],
  },
  {
    canonical: 'hentai',
    rule34: 'anime',
    redgifs: 'hentai',
    aliases: ['anime', '2d', '2d animation', 'ecchi'],
  },
  {
    canonical: 'comic',
    rule34: 'comic',
    redgifs: 'comics',
    aliases: ['comics', 'porn comic', 'western comic', '4koma', 'doujinshi', 'manga', 'webcomic'],
  },
  {
    canonical: 'guro',
    rule34: 'guro',
    redgifs: 'gore',
    aliases: ['gore'],
  },
  {
    canonical: 'monster girl',
    rule34: 'monster_girl',
    redgifs: 'monster girl',
    aliases: ['monstergirl', 'demon girl'],
  },
  {
    canonical: 'pregnant',
    rule34: 'pregnant',
    redgifs: 'pregnant',
    aliases: ['pregnancy', 'impregnation'],
  },
  {
    canonical: 'ahegao',
    rule34: 'ahegao',
    redgifs: 'ahegao',
    aliases: ['ahegao face'],
  },
  {
    canonical: 'lingerie',
    rule34: 'lingerie',
    redgifs: 'lingerie',
    aliases: ['lace lingerie', 'underwear'],
  },
  {
    canonical: 'stockings',
    rule34: 'thighhighs',
    redgifs: 'stockings',
    aliases: ['thighhighs', 'thigh highs', 'pantyhose', 'fishnets'],
  },
];

function cleanKey(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const byAlias = new Map<string, TagSynonymGroup>();
for (const group of TAG_SYNONYM_GROUPS) {
  byAlias.set(cleanKey(group.canonical), group);
  byAlias.set(cleanKey(group.rule34), group);
  byAlias.set(cleanKey(group.redgifs), group);
  for (const alias of group.aliases) {
    byAlias.set(cleanKey(alias), group);
  }
}

export function lookupSynonymGroup(raw: string): TagSynonymGroup | undefined {
  return byAlias.get(cleanKey(raw));
}

/** Maps a tag to its canonical cross-platform name if it belongs to a known synonym group. */
export function canonicalizeTag(raw: string): string {
  const key = cleanKey(raw);
  if (!key) return '';
  return byAlias.get(key)?.canonical ?? key;
}

/** Returns all known equivalent names for a tag (including itself). */
export function expandTagSynonyms(raw: string): string[] {
  const key = cleanKey(raw);
  if (!key) return [];
  const group = byAlias.get(key);
  if (!group) return [key];
  return Array.from(
    new Set([
      group.canonical,
      cleanKey(group.rule34),
      cleanKey(group.redgifs),
      ...group.aliases.map(cleanKey),
    ]),
  );
}

/** Translates a normalized tag into the preferred Rule34 tag syntax (with underscores). */
export function toRule34Tag(raw: string): string {
  const key = cleanKey(raw);
  if (!key) return '';
  const group = byAlias.get(key);
  if (group) return group.rule34;
  return key.replace(/\s+/g, '_');
}

/** Translates a normalized tag into the preferred RedGIFs tag wording. */
export function toRedgifsTag(raw: string): string {
  const key = cleanKey(raw);
  if (!key) return '';
  const group = byAlias.get(key);
  if (group) return group.redgifs;
  return key;
}
