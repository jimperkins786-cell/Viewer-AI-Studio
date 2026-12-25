import type { CommentNode, InboxMessage, RedditPost, SubredditAbout } from './types';

function svgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

const ART_BRUTALIST_PAVILION = svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 760">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1E2633"/>
      <stop offset="55%" stop-color="#3A475A"/>
      <stop offset="100%" stop-color="#D99B66"/>
    </linearGradient>
    <linearGradient id="concrete" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#C8C4BC"/>
      <stop offset="100%" stop-color="#7B7975"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="760" fill="url(#sky)"/>
  <circle cx="940" cy="195" r="78" fill="#F4CFA0" opacity="0.82"/>
  <rect x="0" y="540" width="1200" height="220" fill="#181C22"/>
  <polygon points="120,540 120,250 760,210 760,540" fill="url(#concrete)"/>
  <polygon points="760,210 1050,280 1050,540 760,540" fill="#464A52"/>
  <rect x="180" y="300" width="210" height="190" fill="#19212D"/>
  <rect x="430" y="290" width="250" height="200" fill="#1E2734"/>
  <rect x="450" y="310" width="210" height="160" fill="#E39B5B" opacity="0.32"/>
  <line x1="120" y1="360" x2="760" y2="340" stroke="#2D3138" stroke-width="4" opacity="0.4"/>
  <line x1="120" y1="450" x2="760" y2="440" stroke="#2D3138" stroke-width="4" opacity="0.4"/>
  <rect x="120" y="540" width="930" height="18" fill="#2A2F38"/>
  <rect x="180" y="565" width="490" height="6" fill="#E39B5B" opacity="0.35"/>
</svg>
`);

const ART_ALPINE_RIDGE = svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 760">
  <defs>
    <linearGradient id="dawn" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0E1726"/>
      <stop offset="48%" stop-color="#294364"/>
      <stop offset="85%" stop-color="#C87A5A"/>
      <stop offset="100%" stop-color="#EFC595"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="760" fill="url(#dawn)"/>
  <polygon points="0,560 220,310 420,440 650,210 890,410 1070,290 1200,450 1200,760 0,760" fill="#1A2636"/>
  <polygon points="650,210 735,340 610,335" fill="#F1D6B8" opacity="0.65"/>
  <polygon points="220,310 278,395 190,390" fill="#E7C29E" opacity="0.45"/>
  <polygon points="0,620 310,430 570,580 860,400 1200,590 1200,760 0,760" fill="#111923"/>
  <rect x="0" y="610" width="1200" height="150" fill="#0B1119" opacity="0.82"/>
  <ellipse cx="640" cy="675" rx="340" ry="18" fill="#D98B68" opacity="0.22"/>
</svg>
`);

const ART_KEYBOARD_SPLIT = svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 760">
  <rect width="1200" height="760" fill="#15181F"/>
  <rect x="90" y="130" width="1020" height="500" rx="28" fill="#232833" stroke="#363D4D" stroke-width="3"/>
  <rect x="130" y="170" width="940" height="420" rx="18" fill="#171B22"/>
  <g fill="#2C3340" stroke="#424C5E" stroke-width="2">
    <rect x="160" y="205" width="76" height="76" rx="10" fill="#D95D39"/>
    <rect x="248" y="205" width="76" height="76" rx="10"/>
    <rect x="336" y="205" width="76" height="76" rx="10"/>
    <rect x="424" y="205" width="76" height="76" rx="10"/>
    <rect x="512" y="205" width="76" height="76" rx="10"/>
    <rect x="600" y="205" width="76" height="76" rx="10"/>
    <rect x="688" y="205" width="76" height="76" rx="10"/>
    <rect x="776" y="205" width="76" height="76" rx="10"/>
    <rect x="864" y="205" width="76" height="76" rx="10"/>
    <rect x="952" y="205" width="88" height="76" rx="10" fill="#3B4558"/>
    <rect x="160" y="295" width="112" height="76" rx="10" fill="#3B4558"/>
    <rect x="284" y="295" width="76" height="76" rx="10"/>
    <rect x="372" y="295" width="76" height="76" rx="10"/>
    <rect x="460" y="295" width="76" height="76" rx="10"/>
    <rect x="548" y="295" width="76" height="76" rx="10"/>
    <rect x="636" y="295" width="76" height="76" rx="10"/>
    <rect x="724" y="295" width="76" height="76" rx="10"/>
    <rect x="812" y="295" width="76" height="76" rx="10"/>
    <rect x="900" y="295" width="140" height="76" rx="10" fill="#3B4558"/>
    <rect x="160" y="385" width="144" height="76" rx="10" fill="#3B4558"/>
    <rect x="316" y="385" width="76" height="76" rx="10"/>
    <rect x="404" y="385" width="76" height="76" rx="10"/>
    <rect x="492" y="385" width="76" height="76" rx="10"/>
    <rect x="580" y="385" width="76" height="76" rx="10"/>
    <rect x="668" y="385" width="76" height="76" rx="10"/>
    <rect x="756" y="385" width="76" height="76" rx="10"/>
    <rect x="844" y="385" width="196" height="76" rx="10" fill="#D95D39"/>
    <rect x="316" y="475" width="430" height="76" rx="10" fill="#E5DFD3"/>
  </g>
</svg>
`);

const ART_ANALOG_STREET = svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800">
  <defs>
    <linearGradient id="film" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1E2A2B"/>
      <stop offset="50%" stop-color="#2E3F40"/>
      <stop offset="100%" stop-color="#141B1D"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="800" fill="url(#film)"/>
  <rect x="80" y="100" width="320" height="600" fill="#172022"/>
  <rect x="800" y="140" width="320" height="560" fill="#172022"/>
  <rect x="130" y="210" width="180" height="240" fill="#E8A96B" opacity="0.72"/>
  <rect x="850" y="260" width="190" height="170" fill="#7AC3B2" opacity="0.45"/>
  <polygon points="400,700 540,420 660,420 800,700" fill="#101517"/>
  <line x1="600" y1="430" x2="600" y2="700" stroke="#E8A96B" stroke-width="5" stroke-dasharray="28 24" opacity="0.7"/>
  <circle cx="510" cy="360" r="16" fill="#F6D5A7"/>
  <circle cx="690" cy="360" r="16" fill="#F6D5A7"/>
</svg>
`);

const ART_COMIC_STRIP = svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 1320">
  <rect width="720" height="1320" fill="#F4EFE6"/>
  <g stroke="#1D2129" stroke-width="6" fill="#FFFFFF">
    <rect x="36" y="36" width="648" height="390" rx="8"/>
    <rect x="36" y="458" width="648" height="390" rx="8"/>
    <rect x="36" y="880" width="648" height="390" rx="8"/>
  </g>
  <circle cx="200" cy="240" r="72" fill="#E85D3F" stroke="#1D2129" stroke-width="5"/>
  <text x="315" y="185" font-family="sans-serif" font-size="30" font-weight="700" fill="#1D2129">Panel 1: The Mega-Sub</text>
  <text x="315" y="232" font-family="sans-serif" font-size="22" fill="#4B5563">42,000 upvotes every hour.</text>
  <circle cx="200" cy="655" r="46" fill="#3B82F6" stroke="#1D2129" stroke-width="5"/>
  <text x="295" y="610" font-family="sans-serif" font-size="30" font-weight="700" fill="#1D2129">Panel 2: The Niche Sub</text>
  <text x="295" y="655" font-family="sans-serif" font-size="22" fill="#4B5563">85 upvotes — best post all month.</text>
  <rect x="118" y="1020" width="160" height="110" rx="14" fill="#22C55E" stroke="#1D2129" stroke-width="5"/>
  <text x="310" y="1060" font-family="sans-serif" font-size="30" font-weight="700" fill="#1D2129">Panel 3: Equalized</text>
  <text x="310" y="1105" font-family="sans-serif" font-size="22" fill="#4B5563">Both surface side-by-side at 4.2x MED.</text>
</svg>
`);

const ART_NEBULA_DEEP = svgDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 760">
  <defs>
    <radialGradient id="neb1" cx="38%" cy="46%" r="48%">
      <stop offset="0%" stop-color="#F09B64" stop-opacity="0.8"/>
      <stop offset="50%" stop-color="#4A5F9E" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#0A0E17" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="neb2" cx="68%" cy="54%" r="42%">
      <stop offset="0%" stop-color="#6EB6C7" stop-opacity="0.72"/>
      <stop offset="55%" stop-color="#273659" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="#0A0E17" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="760" fill="#090D16"/>
  <rect width="1200" height="760" fill="url(#neb1)"/>
  <rect width="1200" height="760" fill="url(#neb2)"/>
  <g fill="#F8FAFC" opacity="0.85">
    <circle cx="140" cy="120" r="2"/><circle cx="310" cy="210" r="2.5"/><circle cx="490" cy="145" r="1.8"/>
    <circle cx="710" cy="180" r="3"/><circle cx="960" cy="140" r="2"/><circle cx="1050" cy="310" r="2.5"/>
    <circle cx="240" cy="540" r="2"/><circle cx="580" cy="610" r="2.5"/><circle cx="840" cy="520" r="1.8"/>
    <circle cx="620" cy="370" r="4"/>
  </g>
</svg>
`);

const NOW = Math.floor(Date.now() / 1000);

export const SEED_POSTS_BY_SUB: Record<string, RedditPost[]> = {
  architecture: [
    {
      id: 'arch_01',
      fullName: 't3_arch_01',
      subreddit: 'architecture',
      subredditPrefixed: 'r/architecture',
      author: 'concrete_light',
      title: 'Cantilevered concrete pavilion catching late afternoon light in Zurich',
      selftext: '',
      url: ART_BRUTALIST_PAVILION,
      permalink: '/r/architecture/comments/arch_01/cantilevered_concrete_pavilion/',
      domain: 'i.redd.it',
      createdUtc: NOW - 3600 * 4,
      score: 1480,
      upvoteRatio: 0.97,
      numComments: 84,
      likes: 0,
      saved: false,
      hidden: false,
      over18: false,
      spoiler: false,
      stickied: false,
      flairText: 'Modernism',
      mediaKind: 'gallery',
      thumbnailUrl: ART_BRUTALIST_PAVILION,
      imageUrl: ART_BRUTALIST_PAVILION,
      originalImageUrl: ART_BRUTALIST_PAVILION,
      imageWidth: 1200,
      imageHeight: 760,
      gallery: [
        {
          id: 'g1',
          url: ART_BRUTALIST_PAVILION,
          originalUrl: ART_BRUTALIST_PAVILION,
          isAnimated: false,
          width: 1200,
          height: 760,
          caption: 'West elevation at 17:40',
        },
        {
          id: 'g2',
          url: ART_ANALOG_STREET,
          originalUrl: ART_ANALOG_STREET,
          isAnimated: false,
          width: 1200,
          height: 800,
          caption: 'Approach walkway after rain',
        },
      ],
      isComic: false,
      intraSubIndex: 0,
    },
    {
      id: 'arch_02',
      fullName: 't3_arch_02',
      subreddit: 'architecture',
      subredditPrefixed: 'r/architecture',
      author: 'timber_frame',
      title: 'Joinery details on a zero-fastener cedar library reading room',
      selftext: 'Built using traditional mortise-and-tenon joints with acoustic wool backing behind the slats. Full section drawings linked in comments.',
      url: 'https://www.reddit.com/r/architecture/comments/arch_02/',
      permalink: '/r/architecture/comments/arch_02/joinery_details_cedar_library/',
      domain: 'self.architecture',
      createdUtc: NOW - 3600 * 11,
      score: 360,
      upvoteRatio: 0.95,
      numComments: 41,
      likes: 0,
      saved: false,
      hidden: false,
      over18: false,
      spoiler: false,
      stickied: false,
      flairText: 'Detail',
      mediaKind: 'self',
      isComic: false,
      intraSubIndex: 1,
    },
  ],
  earthporn: [
    {
      id: 'earth_01',
      fullName: 't3_earth_01',
      subreddit: 'earthporn',
      subredditPrefixed: 'r/earthporn',
      author: 'ridge_walker',
      title: 'First alpenglow over the Dolomites after a 4 AM climb [OC] [3840x2430]',
      selftext: '',
      url: ART_ALPINE_RIDGE,
      permalink: '/r/earthporn/comments/earth_01/first_alpenglow_dolomites/',
      domain: 'i.redd.it',
      createdUtc: NOW - 3600 * 5,
      score: 26400,
      upvoteRatio: 0.98,
      numComments: 412,
      likes: 0,
      saved: false,
      hidden: false,
      over18: false,
      spoiler: false,
      stickied: false,
      flairText: 'OC',
      mediaKind: 'image',
      thumbnailUrl: ART_ALPINE_RIDGE,
      imageUrl: ART_ALPINE_RIDGE,
      originalImageUrl: ART_ALPINE_RIDGE,
      imageWidth: 1200,
      imageHeight: 760,
      isComic: false,
      intraSubIndex: 0,
    },
    {
      id: 'earth_02',
      fullName: 't3_earth_02',
      subreddit: 'earthporn',
      subredditPrefixed: 'r/earthporn',
      author: 'fjord_lens',
      title: 'Misty valley floor just before sunrise in western Norway [OC]',
      selftext: '',
      url: ART_ALPINE_RIDGE,
      permalink: '/r/earthporn/comments/earth_02/misty_valley_norway/',
      domain: 'i.redd.it',
      createdUtc: NOW - 3600 * 18,
      score: 11200,
      upvoteRatio: 0.96,
      numComments: 128,
      likes: 0,
      saved: false,
      hidden: false,
      over18: false,
      spoiler: false,
      stickied: false,
      mediaKind: 'image',
      thumbnailUrl: ART_ALPINE_RIDGE,
      imageUrl: ART_ALPINE_RIDGE,
      originalImageUrl: ART_ALPINE_RIDGE,
      imageWidth: 1200,
      imageHeight: 760,
      isComic: false,
      intraSubIndex: 1,
    },
  ],
  mechanicalkeyboards: [
    {
      id: 'mk_01',
      fullName: 't3_mk_01',
      subreddit: 'mechanicalkeyboards',
      subredditPrefixed: 'r/mechanicalkeyboards',
      author: 'gasket_tactile',
      title: 'Machined dark slate 65% build with terracotta accent caps and brass weight',
      selftext: '',
      url: ART_KEYBOARD_SPLIT,
      permalink: '/r/mechanicalkeyboards/comments/mk_01/machined_dark_slate_65/',
      domain: 'i.redd.it',
      createdUtc: NOW - 3600 * 3,
      score: 540,
      upvoteRatio: 0.96,
      numComments: 63,
      likes: 0,
      saved: false,
      hidden: false,
      over18: false,
      spoiler: false,
      stickied: false,
      flairText: 'Custom Build',
      mediaKind: 'image',
      thumbnailUrl: ART_KEYBOARD_SPLIT,
      imageUrl: ART_KEYBOARD_SPLIT,
      originalImageUrl: ART_KEYBOARD_SPLIT,
      imageWidth: 1200,
      imageHeight: 760,
      isComic: false,
      intraSubIndex: 0,
    },
    {
      id: 'mk_02',
      fullName: 't3_mk_02',
      subreddit: 'mechanicalkeyboards',
      subredditPrefixed: 'r/mechanicalkeyboards',
      author: 'solder_bench',
      title: 'Acoustic test comparing polycarbonate vs aluminum plates on the same switches',
      selftext: 'Measured 18 inches above the desk with a condenser mic. Polycarbonate lowered the peak resonance by nearly 350 Hz.',
      url: 'https://www.reddit.com/r/mechanicalkeyboards/comments/mk_02/',
      permalink: '/r/mechanicalkeyboards/comments/mk_02/acoustic_test_plates/',
      domain: 'self.mechanicalkeyboards',
      createdUtc: NOW - 3600 * 14,
      score: 115,
      upvoteRatio: 0.93,
      numComments: 29,
      likes: 0,
      saved: false,
      hidden: false,
      over18: false,
      spoiler: false,
      stickied: false,
      flairText: 'Guide',
      mediaKind: 'self',
      isComic: false,
      intraSubIndex: 1,
    },
  ],
  analog: [
    {
      id: 'analog_01',
      fullName: 't3_analog_01',
      subreddit: 'analog',
      subredditPrefixed: 'r/analog',
      author: 'cinestill_night',
      title: 'Rain-slicked alley after midnight [Leica M6, 35mm f/2, 800T]',
      selftext: '',
      url: ART_ANALOG_STREET,
      permalink: '/r/analog/comments/analog_01/rain_slicked_alley_800t/',
      domain: 'i.redd.it',
      createdUtc: NOW - 3600 * 6,
      score: 890,
      upvoteRatio: 0.98,
      numComments: 52,
      likes: 0,
      saved: false,
      hidden: false,
      over18: false,
      spoiler: false,
      stickied: false,
      flairText: '35mm',
      mediaKind: 'image',
      thumbnailUrl: ART_ANALOG_STREET,
      imageUrl: ART_ANALOG_STREET,
      originalImageUrl: ART_ANALOG_STREET,
      imageWidth: 1200,
      imageHeight: 800,
      isComic: false,
      intraSubIndex: 0,
    },
    {
      id: 'analog_02',
      fullName: 't3_analog_02',
      subreddit: 'analog',
      subredditPrefixed: 'r/analog',
      author: 'medium_format',
      title: 'Late train station platform on medium format [Hasselblad 500C/M]',
      selftext: '',
      url: ART_ANALOG_STREET,
      permalink: '/r/analog/comments/analog_02/late_train_platform/',
      domain: 'i.redd.it',
      createdUtc: NOW - 3600 * 21,
      score: 210,
      upvoteRatio: 0.94,
      numComments: 18,
      likes: 0,
      saved: false,
      hidden: false,
      over18: false,
      spoiler: false,
      stickied: false,
      flairText: '120',
      mediaKind: 'image',
      thumbnailUrl: ART_ANALOG_STREET,
      imageUrl: ART_ANALOG_STREET,
      originalImageUrl: ART_ANALOG_STREET,
      imageWidth: 1200,
      imageHeight: 800,
      isComic: false,
      intraSubIndex: 1,
    },
  ],
  comics: [
    {
      id: 'comic_01',
      fullName: 't3_comic_01',
      subreddit: 'comics',
      subredditPrefixed: 'r/comics',
      author: 'panel_ink',
      title: 'How equalized feeds rescue small communities [OC]',
      selftext: '',
      url: ART_COMIC_STRIP,
      permalink: '/r/comics/comments/comic_01/how_equalized_feeds_rescue/',
      domain: 'i.redd.it',
      createdUtc: NOW - 3600 * 2,
      score: 6420,
      upvoteRatio: 0.95,
      numComments: 134,
      likes: 0,
      saved: false,
      hidden: false,
      over18: false,
      spoiler: false,
      stickied: false,
      flairText: 'OC',
      mediaKind: 'image',
      thumbnailUrl: ART_COMIC_STRIP,
      imageUrl: ART_COMIC_STRIP,
      originalImageUrl: ART_COMIC_STRIP,
      imageWidth: 720,
      imageHeight: 1320,
      isComic: true,
      intraSubIndex: 0,
    },
    {
      id: 'comic_02',
      fullName: 't3_comic_02',
      subreddit: 'comics',
      subredditPrefixed: 'r/comics',
      author: 'sunday_strip',
      title: 'Coffee before standup meeting',
      selftext: '',
      url: ART_COMIC_STRIP,
      permalink: '/r/comics/comments/comic_02/coffee_before_standup/',
      domain: 'i.redd.it',
      createdUtc: NOW - 3600 * 16,
      score: 2100,
      upvoteRatio: 0.92,
      numComments: 47,
      likes: 0,
      saved: false,
      hidden: false,
      over18: false,
      spoiler: false,
      stickied: false,
      mediaKind: 'image',
      thumbnailUrl: ART_COMIC_STRIP,
      imageUrl: ART_COMIC_STRIP,
      originalImageUrl: ART_COMIC_STRIP,
      imageWidth: 720,
      imageHeight: 1320,
      isComic: true,
      intraSubIndex: 1,
    },
  ],
  space: [
    {
      id: 'space_01',
      fullName: 't3_space_01',
      subreddit: 'space',
      subredditPrefixed: 'r/space',
      author: 'narrowband_obs',
      title: '14 hours of narrowband exposure on the Veil Nebula from a Bortle 4 backyard [OC]',
      selftext: '',
      url: ART_NEBULA_DEEP,
      permalink: '/r/space/comments/space_01/14_hours_veil_nebula/',
      domain: 'i.redd.it',
      createdUtc: NOW - 3600 * 7,
      score: 9800,
      upvoteRatio: 0.99,
      numComments: 215,
      likes: 0,
      saved: false,
      hidden: false,
      over18: false,
      spoiler: false,
      stickied: false,
      flairText: 'Astrophotography',
      mediaKind: 'image',
      thumbnailUrl: ART_NEBULA_DEEP,
      imageUrl: ART_NEBULA_DEEP,
      originalImageUrl: ART_NEBULA_DEEP,
      imageWidth: 1200,
      imageHeight: 760,
      isComic: false,
      intraSubIndex: 0,
    },
    {
      id: 'space_02',
      fullName: 't3_space_02',
      subreddit: 'space',
      subredditPrefixed: 'r/space',
      author: 'orbital_mech',
      title: 'Why Lagrange point halo orbits require surprisingly little station-keeping fuel',
      selftext: 'At L2, solar radiation pressure and three-body dynamics allow spacecraft like JWST to stay on station with tiny periodic burns.',
      url: 'https://www.reddit.com/r/space/comments/space_02/',
      permalink: '/r/space/comments/space_02/lagrange_point_halo_orbits/',
      domain: 'self.space',
      createdUtc: NOW - 3600 * 20,
      score: 3400,
      upvoteRatio: 0.97,
      numComments: 162,
      likes: 0,
      saved: false,
      hidden: false,
      over18: false,
      spoiler: false,
      stickied: false,
      flairText: 'Discussion',
      mediaKind: 'self',
      isComic: false,
      intraSubIndex: 1,
    },
  ],
};

export function getSeedCommentsForPost(post: RedditPost): CommentNode[] {
  return [
    {
      id: `c_${post.id}_1`,
      fullName: `t1_c_${post.id}_1`,
      author: 'editorial_eye',
      body: `The framing and lighting in this ${post.subredditPrefixed} post are standout. Notice how the contrast holds up even at full zoom.\n\n> Balance between shadow detail and highlight roll-off is what makes a piece linger.\n\nIf you want to inspect the technical notes, check out r/${post.subreddit} — >!spoiler note: the raw exposure details are listed in the second comment thread!<.`,
      score: Math.max(18, Math.round(post.score * 0.08)),
      likes: 0,
      createdUtc: post.createdUtc + 1400,
      depth: 0,
      isSubmitter: false,
      flairText: 'Top Contributor',
      inlineMedia: [],
      replies: [
        {
          id: `c_${post.id}_1a`,
          fullName: `t1_c_${post.id}_1a`,
          author: post.author,
          body: 'Thanks! Shot this with manual exposure and kept post-processing minimal so the natural tone stayed intact. Happy to answer any setup questions.',
          score: Math.max(9, Math.round(post.score * 0.04)),
          likes: 0,
          createdUtc: post.createdUtc + 2600,
          depth: 1,
          isSubmitter: true,
          inlineMedia: [],
          replies: [],
        },
      ],
    },
    {
      id: `c_${post.id}_2`,
      fullName: `t1_c_${post.id}_2`,
      author: 'curated_reader',
      body: `Really glad this surfaced in my equalized feed alongside bigger subs.\n\n- Crisp composition\n- Clean color separation\n- Great discussion in the replies`,
      score: Math.max(7, Math.round(post.score * 0.03)),
      likes: 0,
      createdUtc: post.createdUtc + 4100,
      depth: 0,
      isSubmitter: false,
      inlineMedia: [],
      replies: [],
    },
  ];
}

export const SEED_INBOX: InboxMessage[] = [
  {
    id: 'msg_welcome_1',
    fullName: 't4_msg_welcome_1',
    author: 'viewer_sync',
    subject: 'Sign in with Reddit for live bidirectional inbox & account sync',
    body: 'Connect your Reddit account once in Account & Sync to sync your real subscriptions, multireddits, votes, saved library, hidden posts, and inbox replies across desktop and Android.',
    createdUtc: NOW - 1800,
    isNew: true,
    wasComment: false,
  },
];

export function getSeedSubredditAbout(sub: string): SubredditAbout {
  const clean = sub.toLowerCase();
  const descriptions: Record<string, string> = {
    architecture: 'Architecture, urban form, structural craft, and spatial photography.',
    earthporn: 'High-resolution landscape photography of the natural world.',
    mechanicalkeyboards: 'Custom mechanical keyboards, switches, acoustics, and keycap design.',
    analog: 'Film photography shot on 35mm, 120 medium format, and large format cameras.',
    comics: 'Original webcomics, strips, and sequential illustration.',
    space: 'Space exploration, astrophotography, cosmology, and orbital mechanics.',
  };
  return {
    name: sub,
    displayNamePrefixed: `r/${sub}`,
    title: `r/${sub}`,
    publicDescription:
      descriptions[clean] || `Community discussions and media from r/${sub}.`,
    subscribers: clean === 'earthporn' ? 23_400_000 : clean === 'space' ? 24_100_000 : 1_120_000,
    activeUsers: clean === 'earthporn' ? 4200 : 680,
    over18: false,
    userIsSubscriber: false,
  };
}
