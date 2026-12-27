# Viewer: UI overhaul and eight new features

You are taking over a working app. Rebuild its interface on every screen, on desktop and Android, and add the eight features in section 7. Keep everything the app can do today.

Look at the mockup before you start: [`mockup.html`](mockup.html) in this folder. It has Desktop and Android switches at the top and a tab per screen. It shows the look and where things sit. Where the mockup and this brief disagree, this brief wins.

## 1. The app

Viewer is a personal Reddit and RedGIFs client. Its owner uses it to look at media, mostly adult content: scrolling, watching, and finding more of what they like. Judge every decision by whether it makes viewing or finding posts better.

React 19, Vite, Zustand 5, Tailwind 4, an Express server, and Capacitor for Android. There is also a Windows build.

**Start from commit `6567432` or later on `main`.** That commit holds the newer search, sampling and tag features listed in section 6. At that commit all 328 tests pass and the type check is clean.

```
npm install
npm run dev      # http://localhost:3000
npm run lint     # type check
npm test
npm run build
```

## 2. What the owner asked for

- A redesign from the ground up that feels normal, simple and joined together, and does not look machine-made.
- A better video player and a better image viewer.
- The same options on a post wherever it is seen. Today, opening a post hides most of the options its card had.
- **Do not over-simplify.** The app has many features and should show them. Common things must not sit behind several menus just to look tidy.
- **Do not clutter it again.** Attach new features to controls that already exist before adding a new control.

The test for every control:

| How often it is used | Where it goes |
|---|---|
| Many times per session | Always visible, one tap |
| Sometimes | Visible where there is room (desktop), one tap away on a phone |
| Set once | In the View panel or Settings, never deeper than one menu |

One home per control. A control may also be in the View panel, but not in three places as today.

## 3. Rules

1. **Remove no feature**, layout, theme, setting or keyboard shortcut unless this brief says so. If you think something should go, list it at the end for the owner.
2. **Do not rewrite the engine.** `src/core`, `src/store`, `server` and sync stay. Change them only for section 7 and for bugs you can show.
3. **Reuse components.** Section 7 names the ones to use. `FloatingMenu`, `PostList`, `SelectionBar`, `FilterPanel`, `SearchOptionsMenu`, `SuggestControls` and `QuickScrollScrubber` already work: restyle them.
4. **Keep the safety blocklist** in `src/core/similarityEngine.ts` (`isBlockedBySafetyGuard`). It cannot be switched off, and every new source of suggestions must go through it.
5. **Add no privacy features.** The owner does not want them. Keep the ones that exist (NSFW cycle, incognito, cover screen, lock) working and reachable.
6. **Keep `data-testid` values and `aria-label`s** on controls that survive.
7. **Split big files as you reach them.** `PostCard`, `UniversalMediaPlayer`, `FullscreenReel`, `SearchResultsView` and `TopBar` are 1,400 to 2,100 lines each. Extract the shared pieces from section 5 instead of copying them.
8. **Do not commit, push or build a release unless the owner asks.**

Two limits in the cloud sync that are easy to break without noticing:

- `firestore.rules` accepts a fixed list of top-level fields. A new one makes every sync fail. New synced data must travel the way `creatorVisits` does: see `packForCloud` and the `visit` namespace in `src/core/prefsSync.ts`.
- `settings` may hold 120 keys. It holds 96 now, plus one reserved. Do not add one per small option.

## 4. Look

Use the Impeccable skill (github.com/pbakaus/impeccable) for design rules and critique, and its Android guidance for the phone. Follow its README to install it, and leave its files out of the app's commits.

**Colour.** This is the default theme. Keep the existing themes and accents: they work through the CSS variables in `src/index.css`, so change the variables and do not hard-code colours in components.

| Use | Value |
|---|---|
| Background, stage | `#000000` |
| Panel | `#17171a` |
| Raised control | `#232327` |
| Line | `#2a2a2f` |
| Text | `#f3f1ef` |
| Quiet text | `#9d9aa1` |
| Accent | `#ffb43a` |
| Upvote, downvote | `#ff6a3d`, `#7c9cff` |

The accent means "playing, selected or new" and nothing else.

**Type.** One family, Schibsted Grotesk, at 12, 14, 16, 20 and 28 px. No monospace for labels, no serif headings. Nothing below 12 px. The app uses 10 to 11 px text in many places today.

**Shape.** 8 px on controls, 10 to 12 px on media and panels. Posts have no box around them: the picture is the card. No card inside a card.

**Icons.** Lucide, as now. `Sparkles` is currently used for For You, More like this, mixes, folders that fill themselves and the Source finder. Give each its own: `blend` for More like this, `compass` for For You, `folder-sync` for folders that fill themselves, `link` for Source.

**Avoid:** all-caps labels, small headings above headings, gradient text, glow, glass panels, long strings joined with dots, tooltips as the only explanation, and animation on load. Motion answers an action, takes 150 to 250 ms, and respects reduced motion.

**Words.** Sentence case and plain words, and the same name for the same thing everywhere. Use these: *Reel* (not Play in one place and Reel in another), *Filter*, *Hide read*, *Community mix* (for balancing), *Community weights*, *Exact*, *Similar spellings* (for fuzzy).

## 5. Layout

### 5.1 Desktop

**Left menu.** Keep it, and keep `[` to hide it.

- Top: Main and After-Hours switch.
- Pages: Feed, For You, Creators, Library, History, Inbox. Creators, Inbox and feeds show a count when there is something new.
- Lists, each foldable and remembered: Your feeds (Reddit feeds, multireddits and equalized feeds under one heading with a New button), Saved mixes, Saved searches, Communities, Following. Keep the filter fields on the last two.
- Bottom: Stats, Account, Settings, and the app download.

**Top bar, one row.** Feed name with its menu, then search, then Random, Video wall and Reel. Reel and Video wall play the list on screen, on every page, so no page needs its own Reel button on desktop. When you are not on the main feed, Back comes first and names where it goes.

**Feed toolbar, one row under it.** This is the main change from the first mockup, which hid too much:

`Sort` `Time` | `All` `Video` `Photos` `Galleries` … | `Filter` `Hide read` | `Community mix` `Weights` | `Layout` `Jump` `Refresh` `View`

- Sort, Time, Community mix and Layout are dropdowns that show their current value. Time shows only for sorts that use it.
- Media types stay "mix any combination", as now. What does not fit goes into Filter.
- `Hide read` is a switch, not a menu item.
- When width runs out, items move into View from the right. Sort, media types, Filter and View never do.

**View panel.** This is today's Quick Controls drawer (`RightControlDrawer`), reordered. It holds everything about the feed, including what the toolbar shows, in four groups:

1. Feed: sort, time, Top of all time without mixing, community mix with its explanations, reset order, reverse scroll, group by flair.
2. Looks: layout (all seven), auto-fit direction and margin, theme, accent, size.
3. Playback: sound, quality, lazy mode.
4. Screen: NSFW, incognito, cover screen.

The separate sort popover and theme popover go away. Their contents are in this panel and in the toolbar dropdowns.

### 5.2 Android

Follow Material 3. Every target at least 48 dp, sheets from the bottom, no hover-only controls. System Back closes the top layer first (sheet, then viewer, then post, then page) and returns to the same place in the feed. Back runs through browser history today, so every new layer must push an entry. Respect the insets in `--safe-top` and `--safe-bottom`.

**Bottom bar, five items:** Feed, For You, Search, Library, You. For You and Creators are hard to reach on a phone today.

- **For You** has three tabs: For you, Creators, Mixes.
- **You** is one page that shows Inbox, History, Stats, Account and Settings without another menu. The unread count shows on the tab.
- **Feed name** at the top opens the feeds sheet: workspace switch, feeds, multireddits, mixes, communities, following.

**Feed top bar:** feed name, Random, Video wall, View.

**Under it, one row of chips that scrolls sideways:** Sort, Time, Video, Photos, Galleries, Filter, Hide read, Mix, Layout, Jump. It hides when scrolling down and returns when scrolling up.

**Reel** is the one floating button. Honour the left- or right-handed setting.

### 5.3 The post actions, the same everywhere

Build one `PostActions` component and one `PostMenu`. Use both in the feed, the opened post, the viewer, search results, Library and For You.

| | Desktop | Phone |
|---|---|---|
| Vote with score, Comments, Save, More like this | visible | visible |
| Download | visible | visible |
| Share, Full screen | visible (Full screen is with the player controls in the viewer) | first row of the menu. Tapping media is full screen |
| More (⋯) | visible | visible |

- Save saves at once. Holding it, or right-clicking, opens the folder list.
- The menu, in this order: folders, follow, tag, select posts, mark read, add community to a feed, copy direct link, open on Reddit, hide, mute person, mute community. On a phone it is a bottom sheet.
- Swipe actions stay as set in Settings.
- Fields that only make sense in one place, such as "Show equalization math", stay in the menu there.

### 5.4 Opened post

- Same `PostActions` as the feed. Today it lacks More like this, folders, download, follow, tag and mute.
- Galleries can be browsed in place, with a strip of thumbnails. Today only the first picture shows.
- Previous and next post, with "12 of 446".
- Wide screens show media on the left and comments on the right. Narrow ones stack them.
- Going full screen and back keeps the feed. `CommentsDrawer` calls `openReel([post], 0)` four times, which drops the list and leaves nothing to move on to. Pass the list the post came from.
- Comment tools stay in one visible row: sort, Source, OP only, find in thread. The buttons for next and previous comment stay.

### 5.5 Viewer: video and pictures

One viewer for both, with the same close, title, actions and position ("12 of 446", or "Picture 2 of 6").

**Video controls on desktop, all visible in one row under the timeline:** play, back 5 s, forward 5 s, sound and volume, time, then speed, A–B, loop, quality, fit, picture-in-picture, full screen. Show the current value in words, such as `1.5×` or `HD`.

**Video controls on a phone, visible:** play, sound, time, speed, A–B, and a gear for the rest in a sheet.

**Picture controls:** fit whole, fill width, fill height, actual size, rotate, flip, slideshow, and the gallery views (carousel, strip, spread, grid). Show the gallery views only for galleries.

Behaviour, on both:

- Controls fade after 2.5 seconds without input and come back on movement or a tap. `H` still pins or hides them.
- **Media follows the finger.** Dragging moves the post with it and it settles on release. Sideways is the next picture, up is the next post, and down at normal zoom closes.
- Double-tap zooms on pictures. On video, double-tapping the left or right side skips 5 seconds. Holding a video still plays at 2×.
- **Comments open beside the media** on desktop and as a half-height sheet on a phone, and the clip keeps playing. Today the viewer closes.
- A clip inside a gallery gets sound and a timeline.
- Speed, sound and fit carry over to the next post. Position in a clip is kept when moving between feed, post and viewer.
- The next two posts load ahead, as now.

**One meaning per key.** Today `S` saves in the feed but `B` saves in the viewer, `B` covers the screen elsewhere, `C` is comments or strip view, and `V` is upvote or fill height.

| Key | Everywhere |
|---|---|
| `J` `K`, up and down | next, previous post |
| left and right | 5 seconds in a clip, otherwise previous or next picture |
| `Space` | play or pause |
| `U` `D` | upvote, downvote |
| `S` | save |
| `C` | comments |
| `M` | More like this |
| `F` | open the Reel, or full screen when already there |
| `H` `P` | hide controls, slideshow |
| `1` `2` `3` `G` | gallery: carousel, spread, strip, grid |
| `W` `E` | in the viewer: fill width, fill height |
| `B` | cover screen |
| `?` | list of shortcuts |

Keys used only in the feed stay (`/`, `[`, `]`, `R`, `X`, `L`, `T`, `W`, `+`, `-`, `O`, Ctrl+K, Ctrl+Z). Keep `V` as a second upvote key in the feed.

### 5.6 Search

Keep the search window (Ctrl+K, `/`) and the results page. They must look and behave the same, using the same row of controls:

`Posts` `Comments` `Communities` `People` | where: `All Reddit` `r/…` `This feed` | `Sort` `Time` `Exact` `Filter` `⋯`

Save this search and More like this sit at the end of the row on the results page. The search field in the top bar is the query field there: do not show a second one.

### 5.7 For You, Creators, Library, profiles, community pages

- **For You:** saved mixes as a row, then the suggestions. More, Less and Deeper on every one.
- **Creators:** people you follow with their new posts first, then the row from feature H.
- **Library:** tabs Saved, Upvoted, Downvoted, Hidden, Read. Under Saved: All saved, Copies, Moments, then your folders. Search, Select, Jump, Reverse, Shuffle and Sync stay visible.
- **Profile:** keep both the quick window and the full page, with the same header: name, Follow, Tag, Mute, More like this, and Reel on a phone.
- **Community page:** Join, Add to feed, More like this, search inside, and Related.

## 6. Where the newest features go

These are already in the code. Do not rebuild them. Place them as follows and check each still works.

| Feature | Place |
|---|---|
| Similar spellings are searched by default | No control. It is the default |
| `Exact` | Visible button in the search row, in the window and on the results page |
| "Other spellings were found too", with a switch to exact | One line above the results |
| Similar spellings for community and people names | No control |
| `⋯` search options, with a dot when changed | End of the search row, always visible |
| Search for posts, comments, communities or people | The tabs. Take them out of the `⋯` menu, so they have one home |
| Look in title, text, flair or link | In `⋯`. When set, show a removable chip in the row, as now |
| Switches for spaces and dashes, word forms, typos, capitals | In `⋯` |
| Search terms such as `"phrase"`, `-word`, `sub:`, `score:>100` | In `⋯`, tap to insert. On an empty search, show four examples under the field |
| Comments tab with matching words marked | A tab. Say in one line that it reads the best-fitting discussions, not all of Reddit |
| Opening a found comment at its place | Scroll to it and mark it for a moment |
| Saved searches remember these options | Left menu list. Show the options as small text under the name |
| Sampling all communities | One slim line under the toolbar: "Sampling 120 of 446", a thin bar, Stop |
| Pausing at Reddit's limit | The same line: "Paused by Reddit, goes on at 14:05" |
| Retrying busy communities | No control |
| Communities without posts, and Check again | The same line: "9 without posts" opens the list in place |
| Sample all, +24, new communities ready, Reset order | Buttons on the same line, only when they apply |
| Custom tags: nice to have, must have, left out | Chips on the More like this page, always visible, never in a menu |
| `×` on a custom tag, `≈` per tag, Similar spellings for all | On the chips and at the end of their row |
| The legend for the signs | One line under the chips, while any tag is set |

When nothing is being sampled and there is nothing to act on, the sampling line disappears.

The active filters, backwards scroll and "climb to #1" notices use the same slim line style. Show at most two such lines at once, with sampling first.

## 7. New features

Each has a place on something that already exists. Total new permanent controls: **Shuffle** in Library, **Save moment** in the player, and the **Moments** chip.

### A. Creators like this, on every profile

**Where:** a row on the full profile page under its header, and at the bottom of the quick profile window. Use the creator rows from `CreatorsFeedView`, each with three thumbnails and the existing Follow button.

**How:** take the communities this person posts in most and find others who post well there. Take the tags on their RedGIFs clips and find others with the same tags. Rank by how much overlaps. `discoverRelatedSubs` in `src/store/suggestions.ts` already reads a creator's posts: move the shared part into `src/core`.

**Rules:** load only when the row comes into view. Keep the answer for a day. Leave out muted people, deleted accounts and the person themself. Show those already followed last.

**Done when:** a profile with ten or more posts shows at least five people with a short reason ("Also posts in r/…", "Same tags: …"), and a profile with too little to go on shows no row at all.

### B. More like this from a folder, search, community or creator

**Where:** the same More like this button, in the header of a Library folder, search results, a community page and a profile. It opens the existing More like this page with its tags, presets and Save mix.

**How:** `openSuggestionsForPosts` takes up to eight posts. A folder can hold hundreds, so build the profile from up to 40 with `buildMultiSeedProfile` and pass it through `startMany(seeds, { initialProfile })`, the way `startSavedMix` does. Pick the 40 by plays, then votes, then newest, and no more than three from one creator. For a community or creator, use their best posts of the year.

**Rules:** name the page after the source, such as "Like your folder Night". A creator page suggests other people: leave their own posts out. The search button uses the results after filtering.

**Done when:** each of the four opens a page with fitting results and tags taken from the group, and Back returns to the same scroll position.

### C. A smarter For You

**Where:** the More, Less and Deeper row in `ForYouView`. Today it shows only on More like this pages.

**How:**

1. Show the row on every suggestion.
2. More and Less change the list at once, below what is already on screen. `steer` in `suggestions.ts` only handles More like this pages today.
3. Remember the answers. They are lost today when a page starts again. Keep the last 500 on the device, and let older ones count less.
4. Count RedGIFs. `signals()` skips every saved or watched RedGIFs clip (ids starting with `rg_`, and posts with an `origin`). Include them, with their tags.
5. Fetch RedGIFs. `askForYouRound` asks only Reddit. Add searches for the strongest tags, and mix them in so that neither source is more than about two thirds of the page.

**Rules:** Less on one post must not ban a whole community. Three from the same community or creator lower it clearly. Undo works on More and Less. Add one line in Settings, "Reset what For You learned".

**Done when:** Less on three clips with the same tag makes that tag clearly rarer in the next 50 results, it is still so after a restart, and RedGIFs clips appear with a reason.

### D. Peek

**Where:** no button. Resting the mouse on a thumbnail for 400 ms, or holding it for 350 ms on a phone, plays it in place, muted. It applies wherever a clip is a still picture: wall, compact and magazine layouts, search, Library and profiles. Galleries step through their pictures.

**How:** use the lowest quality that looks right at that size. Reuse the source picking in `scrubPreview.ts`. Only one plays at a time.

**Rules:**

- A phone hold that moves more than 8 px is a scroll and cancels. Releasing stops the peek and does not open the post.
- Holding already means other things: 2× in the player and select or menu in some lists. Peek applies only to thumbnails, and is off while selecting.
- Prevent the browser's own long-press menu on these thumbnails.
- One setting, "Peek at clips", on by default.

**Done when:** it starts within half a second on a normal connection, moving across a wall never leaves two playing, and memory is flat after 200 peeks.

### E. Saved moments

**Where:** the A–B control in the player. Once both points are set, **Save moment** appears next to it. Saved ones are in Library under **Moments**, beside Copies.

**How:** the points are `loopA` and `loopB` in `UniversalMediaPlayer`. Add a starting loop to its props. Store an id, a small copy of the post, start, end, an optional name and the date. Store the RedGIFs or Reddit id, not the video address: those expire. Get a fresh one on opening, as posts do now.

**Rules:** opening one starts the viewer already looping, and next goes to the next moment. The tile shows the frame at the start and the length. Rename and delete are in its menu, with undo. Saving a moment does not save the post. Sync it as section 3 describes. If the post is gone, say so and offer to remove it. Use the kept copy if there is one.

**Done when:** a moment survives a restart, appears on a second device, and starts within 0.2 seconds of its point.

### F. Shuffle

**Where:** a Shuffle button in the Library toolbar, for whatever is shown: a tab, a folder, a search or Moments. It opens the Reel.

**How:** use `seededShuffle` from `src/core/ranking.ts`. Start playing from what is already loaded, run `loadWholeLibrary` behind it, and shuffle the rest into what has not played yet, so there is no wait. A **Mix in new** switch beside it puts one For You suggestion after every three saved posts.

**Rules:** nothing repeats until everything has played. No two in a row from one creator when that can be avoided. Going back returns to the same order. Mixed-in posts say "New". Remember the switch.

**Done when:** a folder of 300 plays without a repeat, and the first clip starts within a second.

### G. New since last time, in every feed

**Where:** the count in the left menu and feeds sheet that creators already have, for feeds, multireddits and communities. In the feed, a line where the older posts begin.

**How:** follow `src/core/creatorNews.ts` and `markCreatorVisited`. `historyArchive.subreddits` and `.feeds` hold `lastVisitedAt`, but `recordSubVisit` and `recordFeedVisit` overwrite it on opening. **Read the old value first and keep it for the whole visit.**

**Rules:**

- The line only makes sense when sorted by New: "8 new since yesterday" above, "You've seen the rest" where the old ones start. In other sorts, show a chip "8 new" that filters to them, and a small accent dot on each.
- **Send no extra requests for the counts.** Use posts that sampling and normal loading already brought. Asking hundreds of communities would run into Reddit's limit. No number is better than a wrong one.
- A first visit shows nothing as new. Incognito records nothing, as now.
- The existing setting for creator counts covers these too.

**Done when:** opening a feed, leaving and coming back an hour later shows the right count and line, and the network log shows no request made only for counting.

### H. People you keep saving, and communities you keep opening

**Where:** a row at the top of For You and one on Creators, "You keep saving these people". A row in For You, "Communities you keep opening". Use the existing rows with Follow and Join.

**How:** count saves, upvotes and folder posts per creator, as `buildTaste` in `src/core/taste.ts` does. Show people with three or more who are not followed. For communities, use `visitCount` in `historyArchive.subreddits` and saves, for those not joined.

**Rules:** say why ("11 posts saved", "Opened 9 times"). `×` hides one for good. Show at most six, then "Show all". No row when there is nothing.

**Done when:** following someone removes them from the row at once, and hidden ones do not come back.

## 8. Not in this job

Do not build these. The owner left them out:

- A "similar" row under opened posts.
- An endless Reel that adapts as you watch.
- Tappable tags on clips.
- An "Up next" queue.
- Matching by how pictures look, and other changes to how More like this finds posts, beyond B and C.

## 9. Order of work

Finish, check and show each step before the next. The app must work after every one.

1. Colours, type, and the shared pieces: button, chip, dropdown, sheet, menu, slim line.
2. `PostActions` and `PostMenu`, used in every place at once.
3. Desktop frame: left menu, top bar, toolbar, View panel.
4. Android frame: bottom bar, chips, sheets, Back.
5. Opened post.
6. Viewer and player, then the shortcuts.
7. Search, For You, Creators, Library, profile, community, You, Settings.
8. Features, in this order: C, H, B, A, G, E, F, D.

## 10. Before you say it is done

- `npm run lint`, `npm test` and `npm run build` pass. Add tests for the logic in A to H: ranking, shuffle order, new counts, moment sync between two devices, and merging with a device on the older version.
- Look at every screen at 1440×900, 1024×768, 412×915 and 360×800, in the default theme, one light theme and the largest UI size. Nothing overlaps, is cut off or scrolls sideways by accident.
- Go through the tables in sections 5 and 6 and confirm each control exists and works.
- Use the keyboard only on desktop: focus is always visible and Escape closes one layer.
- Scroll 500 posts in the wall and in the feed. It should be as smooth as before, with memory no higher.
- On a real Android phone or emulator: Back from every layer, a video in the Reel, Peek, sheets, and both hand settings.
- Tell the owner what you checked, what you could not check, and anything you think should be removed.
