# YGO Progression Road: web app

A Next.js application designed to track and simulate a "Progression Series" style journey through Yu-Gi-Oh! history. Players start from the first set (or a custom starting point), open packs, build decks, and advance through the timeline by winning matches.

## Core Gameplay Loop

1.  **Open Packs**: Open booster packs from the current set.
2.  **Build Deck**: Use collected cards to build a deck (external to this app currently, or managed via collection view).
3.  **Duel**: Play a match against an opponent (using external simulators like EDOPro or DuelingBook).
4.  **Record Result**:
    *   **Victory**: Advance to the **Winner's Circle**. Spin the Reward Wheel for prizes (Bonus Cards, Bans, Unbans, Redoer Tokens).
    *   **Defeat**: Go to the **Loser's Circle**. Open 3 "Pity Packs" (Tournament Packs from the era) to bolster your collection.
5.  **Advance**: Unlock the next set in the timeline.

## Tech Stack

-   **Framework**: [Next.js 16](https://nextjs.org/) (App Router)
-   **Styling**: [Tailwind CSS](https://tailwindcss.com/)
-   **Animations**:
    -   [Framer Motion](https://www.framer.com/motion/): Handles smooth page transitions (fade/slide effects) in `template.tsx`.
    -   **Tailwind Animate**: Used for micro-interactions (pulse, spin, bounce) and UI feedback.
-   **Language**: [TypeScript](https://www.typescriptlang.org/)
-   **State Management**: React Context API (`AuthContext`, `ProgressionContext`, `NotificationsContext`)
-   **Data Persistence**: the API for signed-in players (series, collections, decks, rewards); LocalStorage for guests (save slots, collection, history)

## Design System

The application follows a strict **"Ancient Egyptian / Stone & Parchment"** aesthetic to evoke the classic Yu-Gi-Oh! feel.

### Global Styles (`globals.css`)
We use CSS variables to define the theme:
-   **Colors**:
    -   `--primary`: `#d4af37` (Metallic Gold)
    -   `--secondary`: `#4a148c` (Deep Purple)
    -   `--card-bg`: `#1a1a1a` (Dark Card Background)
-   **Utility Classes**:
    -   `.stone-panel`: The core container style. Features a dark stone texture, 3D beveled borders (using `border-color` tricks), and deep drop shadows.
    -   `.parchment-bg`: Used for inputs and buttons. Features a paper texture and serif typography.

### Typography
-   **Headings**: `Russo One` (Google Fonts) - Bold, techno/industrial feel, used for titles.
-   **Body**: `Outfit` (Google Fonts) - Clean, modern sans-serif.
-   **Parchment**: `Times New Roman` - Used within parchment elements for authenticity.

### Loading
Wherever a screen waits on something it shows the same mark, [src/components/ui/Loader.tsx](src/components/ui/Loader.tsx): a deck lying on the table being cut over and over (a packet pulled out and swung onto the top in one sweep, the next already leaving as it lands), with what it's waiting for underneath. The motion is worked out frame by frame, each card on a spring, so no two cuts match; the look is in `loading-mark.css`. With reduced motion the deck just lies there. `scripts/drivers/loader.mjs` shoots frames of it on desktop and phone.

### Sound
Three small synthesisers, and recordings for the music and for a card turning over in a duel. The synthesisers: the pack stage (`components/packs/stage/fx.ts`), the duel (`components/duel/sfx.ts`), and the rest of the app ([src/lib/ui-sound.ts](src/lib/ui-sound.ts)). The last is deliberately quiet: a soft tap for a button, a page turning for a link, a pluck for a choice, a small chime for something confirmed. One listener on the page (`components/layout/UiSound.tsx`) gives every control its sound by what it is; an element overrides it with `data-sound` (`tap`, `page`, `open`, `pick`, `confirm`, `back`, or `none`). The duel field is left to its own sounds. "Sound" in the menu's Options switches all of it off.

Moments that happen once have fuller sounds of their own, played where they happen with `uiMoment(name)`: a victory or defeat recorded, the prize wheel (a click per divider passing the pointer, timed from the spin's own easing by `uiWheelSpin`, then the landing), a relic opening on the altar, the title's start, the invitation's seal and letter, the star chips, a notification arriving, a deck unlocked on the duel's result. The duel's own win and lose (in `sfx.ts`) end on a held chord and a low toll.

A card turning over sounds wherever it turns: in the pack stage, and in the duel as a Flip Summon, an activation, a Set, or, when it just turns (a face-down monster attacked, Book of Moon), `sfx.turnUp` or `sfx.turnDown`, told from the field before and after by `components/duel/turned.ts`.

**Music** ([src/lib/music.ts](src/lib/music.ts)) is recorded songs, streamed: each place (the app, the Bots Arena, a duel) has a few, which play in turn, and coming back to one picks up its song where it was left. In a duel, `RIVALS` gives the duelists of the Bots Arena songs of their own (a song may belong to several), and a duel with your rival has a song of its own when the record is tied or can be tied by it (`isDecider`; never the first duel). The duel's page says which with `cueDuel`. `components/layout/BackgroundMusic.tsx` starts it at the first touch and stops it while the page is out of view. It has its own switch in the menu's Options and in the duel menu (`ygo-music`), and "Sound" in Options turns it off with everything else. `scripts/drivers/music.mjs` listens to it in the browser.

**The recordings** are in `public/sounds`, all CC0, with their sources in [CREDITS.md](public/sounds/CREDITS.md). `scripts/sounds/build.py` makes them from the originals (it levels the songs, prepares the boss fights' loops and cuts the card sounds). `shop/` and `bossfight/` are kept for features to come.

### Field Spells set the scene
A face-up Field Spell turns the battlefield into its picture ([src/components/duel/FieldScene.tsx](src/components/duel/FieldScene.tsx), `field-scene.css`): cut out of the card's own scan, it opens out from the Field Zone, drifts slowly, and the mats turn to smoked glass over it. It works for every Field Spell; those listed in [src/lib/field-scenes.ts](src/lib/field-scenes.ts) also have a kind (sea, dark, forest…), which gives the air its colour and movement. With one on each side, each duelist has their own half. `scripts/drivers/field-scene.mjs` plays some in a real duel.

### Dropdowns
Every dropdown is `Dropdown` ([src/components/ui/Dropdown.tsx](src/components/ui/Dropdown.tsx)), never the browser's `<select>` (its list can't be styled). A field that opens a list in the app's look, drawn over the page so no panel clips it, under the field or above it where there's more room. Options take a `hint` (a deck's size), a `group` heading, an `icon`, and `disabled` for a row that is shown but locked. Keys as a listbox: arrows, Home/End, typing a name, Enter/Space, Escape. `className` dresses the field for where it stands (parchment in the deck builder, lacquer in the arena).

### Borrowed decks (Bots Arena)
In the Bots Arena you duel with one of your own decks or one borrowed from a duelist of the anime, so a guest with no deck can play at once. Yugi's and Kaiba's Duelist Kingdom decks can be borrowed from the start (`STARTER_DECKS` in `shared/src/duel/duelists.ts`); beating a duelist in a practice match lends the deck they played (each era, and each competitive build, on its own). Signed in, the server works out what was won from the practice matches on record and refuses a deck not won (`borrow` in `POST /series/:id/duels`, `beaten` in `GET /duels/practice/record`); a guest's wins are kept in the browser with their record (`ygo-bot-record`). `scripts/drivers/arena-decks.mjs` plays it, and the dropdown, on desktop and phone.

### The Guide (Yugi)
Yugi slides in from the left with his words typed into a stone tablet, then leaves; nothing on the page moves for him.
-   **When he speaks**: opening a set's card list, looking at a card, a notable card flipping in the opener, the haul, and a recorded duel (solo and duo lines differ). Several lines play as a dialogue he waits on (▼, tap for the next).
-   **What he says**: [src/lib/guide/lines.ts](src/lib/guide/lines.ts) picks the line; [src/lib/guide/store.ts](src/lib/guide/store.ts) queues them (priorities, a gap between tips, no repeats in a visit); [src/components/layout/GuideSprite.tsx](src/components/layout/GuideSprite.tsx) shows them.
-   **What he talks about**: only cards that mattered in real decks of the era (staples, the beatsticks tournaments played) and cards he remembers from his, Kaiba's and Joey's duels, from the notes in `src/data/guide/sets.json`. A card's worth depends on the stage: a note with `until` is only said up to that set (Fissure is great at the start, not twenty sets in); memories never expire. A note is a tip, not the card read aloud: a real combo of the era, when to play or hold it, or what it beats. On a repeat he only speaks when more copies make a deck better (`_multiples`, with why).
-   **Checked, not remembered**: `scripts/guide/build.mjs` checks every card a note is about against its set, and every card a line names (a combo's other half) against the pool at that set, so he never suggests a card nobody can own yet; `scripts/guide/pool.mjs <stage>` shows a stage's pool for checking a note's claims; `npx tsx scripts/guide/simulate.ts` prints what he'd say over real openings.
-   **Welcome**: the main menu says hello and points to Campaign Mode; the new-run form explains its choices; a run's first timeline visit gets a tour of the game loop; each screen explains itself the first time it opens. Lines are in `src/data/guide/welcome.json` (solo and duo, guest and signed-in wordings; `{rival}` is the rival's own name), each with what it spotlights. Said once per device (`ygo-welcome-done`); Options can replay them. `scripts/drivers/welcome-flow.mjs` plays it all as a new guest.
-   **Bots Arena**: he knows everyone on the roster ([src/lib/guide/arena.ts](src/lib/guide/arena.ts), lines in `src/data/guide/arena.json`). Picking an opponent gets his word on them: who they are to him and how to duel them. Coming back from a practice match gets his reaction (read off the record, which moved by one since the arena was last open: `ygo-arena-record-seen`), and after a few results he points to the next duelist up the roster, or one down. With no deck of their own he points to the two that can be borrowed and offers the way to the deck builder; when a match wins a duelist's deck he says so (`ygo-arena-decks-seen`). `build.mjs` checks every card a duelist's lines name is in every one of that duelist's lists. `scripts/drivers/guide-arena.mjs` plays it on desktop and phone.
-   **Spotlight**: a line with a `target` rings it in gold and dims the page around it (`GuideSpotlight.ts`). On wide screens he always comes in from the left; when his tablet would cover the target it rises above it. On phones he stays along the bottom, and his strip rises just above a target it would cover. While he has more to say (▼), only a tap on his tablet moves him on.
-   **Options**: the main menu's Options turn him, the sound and his typewriter keys on or off. Options can also replay his welcome.
-   **Cards that aren't out yet.** A note may name a card from a later set only if it says when it comes: `{set:DB}` is said as that set's name, underlined, and a tap on it opens that set's card list (`/packs?set=N&list=1`); `{when:DB}` is said loosely, counted from where the player stands ("next set", "in six sets"). Once that set is reached the line is dropped. `scripts/guide/build.mjs` fails on a later card with no such mark, and writes `data/guide/set-names.json` for the names. `scripts/drivers/guide-arrival.mjs` checks it in the browser.

## Data & APIs

### Card Data
-   **Source**: [YGOPRODeck API](https://db.ygoprodeck.com/api/v7/cardinfo.php).
-   **Filtering Logic** ([src/lib/api.ts](src/lib/api.ts)):
    -   **Era Cutoff**: Sets released before August 2017 (Pre-Link Era).
    -   **Inclusions**: Core Booster Sets and **Reprint Sets** (e.g., *Dark Beginnings*, *Mega Packs*) are included to allow players to catch up on older cards.
    -   **Exclusions**: Specific side products like Structure Decks, Starter Decks, Tins, and Duelist Packs are filtered out to maintain a "Progression" challenge.

### Pack Opening Logic
One of the most complex and carefully researched aspects of this application is the **pack opening simulation** ([src/lib/pack-logic.ts](src/lib/pack-logic.ts)).

#### Implementation Highlights
-   **Accurate Rarity Ratios**: We've extensively researched pack ratios from forum discussions, unboxing videos (shoutout to Ruxin34), and official sources to replicate authentic pull rates.
-   **Era-Based Configurations**: 8+ distinct eras from *Legend of Blue Eyes White Dragon* (2002) to *Eternity Code* (2020+), each with historically accurate ratios.
-   **"Hat" Method**: Uses LCM (Least Common Multiple) of ratios to create a fair probability distribution. For example, LOB with ratios 1:6 Super, 1:12 Ultra, 1:31 Secret creates a "hat" of 372 possibilities.
-   **Premium Gold Card Ranges**: Implements variant-specific card number filtering for Premium Gold sets (original, Return of the Bling, Infinite Gold).
-   **Smart Fallback Logic**: When a rolled rarity has no available cards, cascades through rarity hierarchy instead of defaulting to common.
-   **Pack Validation**: Warns and auto-fills when sets have insufficient cards for expected pack composition.

#### Supported Pack Types
| Pack Type | Card Count | Examples |
|-----------|------------|----------|
| **Core Sets** | 9 cards | LOB, IOC, POTE (7-8 commons, 1 rare, 1 foil slot) |
| **Tournament Packs** | 3 cards | TP, CP, TU, AP, OTS (2 commons, 1 variable) |
| **Duelist Packs** | 5 cards | Jaden, Yusei, Kaiba (3 commons, 1 rare, 1 foil) |
| **Reprint Packs** | 12 or 9 cards | Dark Beginning/Revelation (12), Retro Pack (9) |
| **Premium Gold** | 5 cards | 2 Gold Secrets, 3 Gold Rares with card # ranges |

**Full Documentation**: See [src/data/pack_opening_rules.md](src/data/pack_opening_rules.md) for complete ratio breakdowns and sources.

### Images
-   **Hosting**: Images are hosted on **Cloudflare R2** to ensure fast delivery and avoid hotlinking.
-   **Pack Art**: High-quality booster pack images are scraped from Yugipedia using `scripts/images/generate_image_map.js` to ensure they match the correct resolution and aspect ratio.

## Asset Pipeline

We use a suite of custom scripts to maintain assets and data integrity:

### Python Tools (`tools/` at repo root)
-   **`generate_buttons.py`**: Composites text onto blank button templates using `PIL`. Applies "engraved" text effects (inner shadow, highlight) for a 3D look.
-   **`remove_bg.py`**: Removes solid background colors from sprite assets.
-   **`crop_stats_panel.py`**: Crops images down to their non-transparent content bounds.

### Prop prototypes (`tools/blender/render_props.py`)
Candidate art for the duel's die and coin and for the medallion of a player with no photo, three alternatives each, built with the altar's kit: `blender -b --factory-startup -P tools/blender/render_props.py` writes PNGs into `tools/blender/out/props` (not committed). The duel uses the ivory die (all six faces, `--only die-ivory-face`) and the eye coin; the medallion of a player with no photo shows the duelist chip. `node web/scripts/images/prop-art.mjs` packs those into `web/public/ui/duel`.

### Rewards altar art (`tools/blender/`, `tools/comfy/`)
The relics on the rewards altar, the padlock and the altar are Blender renders, built and rendered by a script (no hand-made `.blend` file), then packed for the site:

```sh
blender -b --factory-startup -P tools/blender/render_relics.py     # PNGs into tools/blender/out (not committed); --only chest, --stills, --draft
node web/scripts/images/relic-art.mjs                              # WebP into web/public/ui/rewards
```

-   Each relic is a still (`<name>.webp`); one that opens when its reward is claimed also has `<name>-open.webp`, ten frames side by side that `rewards.css` steps through. A frame shows 1.5 times the still's view, so a lid has room to swing: `FRAMES` and `FRAME_SCALE` in the script match `OPENING_FRAMES` in `relics.ts` and `.rw-frames` in `rewards.css`.
-   Never edit the WebP files by hand: change the script and render again.
-   **Snatch Steal** is the exception: a redraw of the card's scene by FLUX.2 Klein in the local ComfyUI, from the card art (`tools/comfy/refs/`). The prompt and seeds are in `tools/comfy/relic_snatch.json` (the pick is `snatch-statuette`, seed 12); `tools/comfy/cutout.py` removes the background into `tools/comfy/picks/snatch.png`, which `relic-art.mjs` packs with the rest. It stands on the altar instead of hovering (`stands` in `relics.ts`).

### Versus plate art (`tools/blender/render_versus.py`)
The "you VS your rival" plate on the play screen (`DuelLauncher.tsx`) is rendered the same way, with the altar's lights and materials (the script imports `render_relics.py`):

```sh
blender -b --factory-startup -P tools/blender/render_versus.py     # PNGs into tools/blender/out/versus (not committed); --only gem, --draft
node web/scripts/images/versus-art.mjs                             # WebP into web/public/ui/versus
```

-   `plate.webp` is used as a CSS `border-image`: its corners (64px) stay as drawn, its edges and middle stretch. Keep the corner bosses inside that 64px if the plate changes.
-   A medallion is three layers: `face-*.webp`, the initial or photo, and `rim-*.webp` on top. The rim's hole is 70% of its width (`RIM_IN` in the script, the photo's 74% in `duel-launcher.css`).
-   The pictures reach the stylesheet as `--vs-*` custom properties set by `DuelLauncher.tsx`.

### Node.js Scripts

**Image & data pipeline (`web/scripts/images/`)**
-   **`generate_image_map.js`**: Fetches the list of sets, filters them, and then scrapes Yugipedia for the highest quality booster pack image, handling redirects and file format variations (.jpg/.png).
-   **`migrate_images.js`**: Batch downloads card images and uploads them to Cloudflare R2.
-   **`migrate_missing_artworks.js`**: Uploads alternate card artworks to Cloudflare R2.
-   **`optimize_images.js`**: Generates and uploads multiple pre-optimized image sizes (sm/md/lg) to R2.
-   **`process_sprites.js`**: Removes solid backgrounds from Guide sprite PNGs in `public/`.
-   **`relic-art.mjs`**: Packs the rewards altar's renders into `public/ui/rewards` (see above).
-   **`versus-art.mjs`**: Packs the versus plate's renders into `public/ui/versus` (see above).

## Architecture Overview

### The page never scrolls or zooms
Every page is a fixed, full-height shell; only its own lists scroll. `html` and `body` are `overflow: hidden`, and page zoom is off (`viewport` in `layout.tsx`, `touch-action` on `html` in `globals.css`): a page left a few percent zoomed could be dragged about in every direction on a phone. Don't re-allow `pinch-zoom` on an element; `scripts/drivers/phone-page-scroll.mjs` checks all of this.

### Persistent Navigation: AppNav

The nav bar is the app's persistent chrome — like a browser's address bar, it must
look and sit **identically** on every page and never re-mount or animate on
navigation. It is a single self-gating component, [src/components/layout/AppNav.tsx](src/components/layout/AppNav.tsx),
rendered **once** in [src/app/layout.tsx](src/app/layout.tsx) — never inside a page.

-   **Allow-list, not per-page:** AppNav uses `usePathname()` to render only on the
    "app main zone" routes (`/timeline`, `/collection`, `/deck-builder`, `/packs`,
    `/record-match`, `/rewards`) and returns `null` everywhere else (menu,
    onboarding, root have no nav). To put the nav on a new page, add its route to the
    allow-list — do **not** render a bar in the page.
-   **Layout frame:** `<body>` is `h-screen grid grid-rows-[auto_1fr]`. AppNav is the
    `auto` row; the routed page fills the `1fr` content row inside
    `<main className="relative min-h-0 min-w-0">`. Because the nav lives above (and
    outside) `template.tsx`, it sits below the page-transition animation and stays
    put. `template.tsx`'s motion wrapper carries `h-full` so the height chain reaches
    each page (without it, inner `.custom-scrollbar` containers lose their bounded
    height).
-   **Pages fill the content row:** in-scope pages use `h-full` (not `h-screen` /
    `min-h-screen`), including their loading / empty / Suspense states, so they sit
    exactly below the nav.
-   **Prop-less, links-only:** the bar is the standard variant everywhere (there is no
    per-page back-arrow/title bar). It can still vary by route from within — e.g. the
    current page's link is highlighted gold (`.topbar-nav-link--active`). A back
    affordance, if needed, belongs in the page content, not the nav.

### Layout Scaling: ScaleWrapper

The `ScaleWrapper` component ensures the deck-builder's fixed 1920px-wide desktop
layout maintains exact horizontal proportions on any screen.

#### Currently using ScaleWrapper:
- `/deck-builder` - DuelingBook-style deck constructor (the only page that uses it)

#### How it works:
ScaleWrapper scales relative to its **container** (not the viewport). It's
`position: absolute; inset: 0`, so it fills whatever `relative` box it's placed in —
in practice the layout's `1fr` content row **below** the persistent nav — and watches
that box with a `ResizeObserver` rather than `window` resize. This keeps the nav
unscaled and above the scaled board.

1. **Width-based scaling:** `scale = containerWidth / 1920`
2. **Adaptive height:** `designHeight = containerHeight / scale`
3. **Result:** Content always fills its container exactly, no margins, no clipping

The math ensures that in ANY container:
- Scaled width = container width (fills exactly)
- Scaled height = container height (fills exactly)

#### Requirements for content inside ScaleWrapper:

| Do | Don't |
|----|-------|
| `h-full` | `h-screen` or `min-h-screen` |
| `absolute` positioning | `fixed` positioning |
| Flexbox with `flex-1` | Hardcoded pixel heights |
| `w-full` on containers | Viewport units (`vw`, `vh`) |

**Why no `fixed` positioning?** CSS `transform` creates a new containing block, so `fixed` elements inside are positioned relative to the transformed container, not the viewport. Use `absolute` instead - it achieves the same effect.

#### Example usage:
```tsx
import ScaleWrapper from "@/components/deck-builder/ScaleWrapper";

export default function MyPage() {
    return (
        // Use backgroundColor="transparent" to show global background
        <ScaleWrapper backgroundColor="transparent">
            <div className="h-full w-full relative">
                {/* Use absolute instead of fixed */}
                <div className="absolute top-4 left-4">...</div>
                <div className="absolute bottom-4 right-4">...</div>
            </div>
        </ScaleWrapper>
    );
}
```

#### Props:
- `backgroundColor` (optional): Background color of outer container. Default: `#0f172a`. Use `"transparent"` to show global app background.

**Full technical documentation**: See [Fixed_app_scale_progress.md](Fixed_app_scale_progress.md) for the complete 14-attempt development history and mathematical rationale.

### Project layout
-   `src/app/<route>/page.tsx`: each route's page component (state, data loading, handlers).
-   `src/components/<feature>/`: components for one feature (`deck-builder`, `packs`, `rewards`, `onboarding`, ...); `ui/`, `card/` and `layout/` are shared.
-   `src/lib/`: pure logic and API access (`repo/` holds the `GameRepository` with `RemoteRepo` and `LocalRepo`); `src/hooks/`: shared hooks; `src/context/`: the providers.

### `src/app` (Routes)
-   **`/`**: Title screen and the Duelist Kingdom onboarding (sign up on the invitation letter, sign in, password reset, Google name claim). Email links and the Google redirect land here. A new account can bring this browser's guest saves along.
-   **`/menu`**: Main menu. Campaign Mode lists your series (solo or duo), with the new-series form (mode, rival, starting set, packs per set), invites from rivals, and any guest saves left in this browser to move into the account.
-   **`/join`**: An invitation to a duo series, from a link (`?code=`) or a named invite (`?invite=`). Signed out, it keeps the code through sign-in.
-   **`/privacy`** and **`/terms`**: What's kept about a player and why, and the rules of the house (with the fan-project notice and the open-source credits). Plain text pages on one sheet (`app/privacy/privacy.css`), open to anyone, signed in or not; linked from the menu's footer (Privacy · Terms · Source), the sign-up letter and the user area. The privacy page states what the code does: change one with the other. The notice's wording, the source link and the contact address are in `src/lib/about.ts`.
-   **`/timeline`**: Timeline visualization of unlocked sets.
-   **`/record-match`**: Match recording interface.
-   **`/rewards`**: Reward ledger (claim wheel prizes and pity packs). A win's wheel itself isn't kept here: an unspun one sends the player to `/record-match`, where it is spun.
-   **`/packs`**: Pack opening simulator with 3D flip animations.
    -   **No-Scroll Design**: Optimized layout to fit all cards within the viewport on various screen sizes.
    -   **Summary View**: Displays a "Finished Opening" summary where cards are grouped by rarity (Common -> Secret Rare) and sorted alphabetically, matching the Set Details view.
    -   **Tooltips**: Hovering over flipped cards (or cards in the summary) reveals detailed card information.
-   **`/collection`**: Comprehensive collection manager.
    -   **Filtering**: Advanced filters for Set, Rarity, Card Type, Attribute, Level/Rank/Link, Scale, and ATK/DEF stats.
    -   **Import/Export**: Supports importing and exporting collections via **.YDK** files (compatible with EDOPro/DuelingBook).
    -   **Pagination**: Client-side pagination for performance with large collections.
    -   **Layout**: Responsive grid that adapts to screen size (up to 9 columns on large screens).
    -   **Hover Details**: Hovering over a card displays a high-resolution tooltip with card effects and stats.
-   **`/deck-builder`**: DuelingBook-style Deck Constructor.
    -   **Unified Deck View**: Single view managing Main (60), Extra (15), and Side (15) decks with drag-and-drop support.
    -   **Advanced Search**: Granular filtering (Name, Desc, Race, Attribute, Stats) matching the DuelingBook aesthetic.
    -   **Deck Management**: Save/Load/Delete functionality persisted via `ProgressionContext`.
    -   **Card Info Panel**: Left-side panel displaying full card image and scrollable description text for long card effects.
    -   **Double-Click to Add**: Quickly add cards to deck by double-clicking in the search panel.

The app talks to the API through `src/lib/auth-client.ts` and `src/lib/repo/remote.ts`; set `NEXT_PUBLIC_API_URL` (e.g. `http://localhost:4100`) when the API is on another origin, and list the web origin in the API's `ALLOWED_ORIGINS`.

### Your data (the user area)
The medallion's panel (`components/layout/UserArea.tsx`) ends with a player's say over what's kept. Signed in: **Download my data** saves `GET /api/account/export` as a JSON file, and **Delete my account** opens a red tablet that says what goes and asks for the password (an account that only signs in with Google types its duelist name), then calls `POST /api/account/delete` and returns to the title screen. A guest has **Erase guest data**: every guest run is deleted through the repo as the run list does, then `eraseGuestData` (`lib/guest-saves.ts`) clears what's kept beside them (the record against the bots, practice-duel keys, deck drafts); preferences stay. A dialog's message may hold a field (`focusField` in `GameDialog`).

### `src/context`
-   **`AuthContext`**: The signed-in account (or none, for a guest), sign-in and sign-out.
-   **`ProgressionContext`**: The active series and the player's own state in it, as async commands (open packs, report a match, spin, claim a reward, save a deck). It runs them through `RemoteRepo` when signed in and `LocalRepo` (localStorage) for guests.
-   **`NotificationsContext`**: The rival's moves, kept on the server and pushed live over a WebSocket, shown by the bell in the nav; pending invites.

## Recent Improvements

### Deck Builder Polish (December 2025)
-   **[✓] Card Info Panel Layout**: Removed black bars from card images, optimized space allocation
-   **[✓] Fixed Button Panel**: Button controls stay fixed at bottom, don't shift with card content
-   **[✓] Scrollable Descriptions**: Large card descriptions now scroll instead of pushing buttons off-screen
-   **[✓] Save/Load Deck Fix**: Fixed critical bug where decks weren't persisting to localStorage
-   **[✓] TopBar Consistency**: Fixed font styling differences between deck builder and other pages
-   **[✓] Text Clipping Fix**: Resolved "PROGRESSION" text being truncated at screen edge
-   **[✓] Lint Cleanup**: Fixed unused imports, `let` to `const`, added `rank` property to Card interface

### Pack Logic Validation & Enhancements (December 2025)
-   **[✓] Pack Logic Audit**: Comprehensive validation of pack opening ratios against documented rules
-   **[✓] Premium Gold Implementation**: Added card number range filtering for all Premium Gold variants
-   **[✓] Smart Fallback System**: Improved foil slot logic to cascade through rarity hierarchy
-   **[✓] Pack Validation**: Added underflow detection and auto-fill for incomplete packs
-   **[✓] Inline Documentation**: Added extensive comments linking code to pack_opening_rules.md
-   **[✓] Type Safety**: Fixed rewards page type errors (CardSet vs string)
-   **[✓] Suspense Boundaries**: Resolved Next.js static generation issues with useSearchParams
-   **[✓] Custom Hook Refactor**: Extracted card tooltip logic into a reusable `useCardTooltip` hook (since replaced by `useCardPeek` in `src/components/card/CardPlate.tsx`)

### Drag and Drop Optimization & Testing (December 2025)
-   **[✓] Performance Optimization**: Refactored drag preview to use `useRef` + `requestAnimationFrame` + CSS `translate3d()` for GPU-accelerated rendering (eliminates re-renders on mouse move)
-   **[✓] Ghost Image Fix**: Preloaded empty drag image to prevent native browser ghost appearing on first few drags after page reload
-   **[✓] State Management**: Added defensive cleanup via `useEffect` in DeckSlot component to prevent stuck "midair" cards
-   **[✓] Error Handling**: Wrapped drop handlers in try-catch-finally blocks ensuring drag state always resets
-   **[✓] Testing Infrastructure**: Implemented Jest + React Testing Library with full Next.js support
    -   Created 15 automated tests covering DeckSlot state management, grid rendering, and integration
    -   All tests passing with proper mocking of context, API, and components
    -   Added npm scripts: `npm test`, `npm test:watch`, `npm test:coverage`
-   **[✓] Build Verification**: Confirmed all changes compile successfully with TypeScript and Next.js build

### Deck Builder Import/Export & Usability (December 2025)
-   **[✓] YDK Import**: Import decks from `.ydk` files (EDOPro/DuelingBook format) with proper main/extra/side separation
-   **[✓] YDK Export**: Export current deck to `.ydk` file with File System Access API support and fallback
-   **[✓] Cross-Grid Drag**: Fixed drag-and-drop between main/extra/side grids - cards can now be moved freely between zones
-   **[✓] Drag-to-Remove**: Drag a card outside any grid to remove it from the deck
-   **[✓] Deck Loading Fix**: Fixed bug where loading saved decks showed empty grids - now fetches missing card data automatically
-   **[✓] Sort Function**: New Sort button organizes cards by type (Monsters → Spells → Traps), alphabetically within each category
-   **[✓] Map Integration**: "Prepare Your Deck" button on campaign map now navigates to deck builder
-   **[✓] Alternate Artworks**: Migration script ([migrate_missing_artworks.js](scripts/images/migrate_missing_artworks.js)) to upload alternate card artworks to Cloudflare R2

## Future Roadmap

-   **[✓] Loser's Circle**: ~~Implement the "Pity Pack" opening flow for defeated players~~ (Completed)
-   **[✓] Winner's Circle**: The Reward Wheel (the server picks the prize for signed-in players).
-   **[✓] Accounts and duo series**: Server-side series, rival invites, confirmed results, live notifications.
-   **[✓] Deck Builder**: Integrated DuelingBook-style deck constructor with Drag-and-Drop, card details on hover and basic filtering.
-   **[ ] Mobile Optimization**: Improve touch targets and layout for phone users.
-   **[ ] Box Opening Mode**: Simulate opening full boxes with guaranteed distribution (4 Supers, 2 Ultras per LOB box, etc.).

## Development

### Setup
```bash
npm install
npm run dev
```

### Adding New Features
1.  **Update Documentation**: If you add a feature, update this README.
2.  **Follow Design**: Use existing `StonePanel` and `ParchmentButton` components.
3.  **Verify Assets**: Ensure new images are optimized and follow the naming convention.
