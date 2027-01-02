# YGO Progression Road

A web app for playing a Yu-Gi-Oh! "progression series": you start in 2002 with the
first booster set, open packs, build a deck from what you pulled, and unlock each
new set in release order by winning duels.

**Live app:** https://ygo.progression-road.workers.dev (the files from Cloudflare, `web/wrangler.jsonc`, with the card pictures and the duel engine's data from an R2 bucket through `/store`, and the card data as files of the build: after a `sync-cards`, publish the site again; accounts, saves and live duels from a server on Render, `render.yaml`). To publish the site: `npm run build:cloudflare -w web`, then `npm run deploy:cloudflare -w web`; a push to `main` updates the server

## Features

- **Pack opening** with historically accurate pull rates for 8+ eras of sets, from
  *Legend of Blue Eyes White Dragon* onward. Ratios were researched from community
  data and unboxings, then turned into a fair "hat" draw.
- **Deck builder** with drag and drop, main, extra and side decks, card search and
  filters, and `.ydk` import/export for use in EDOPro or DuelingBook.
- **Campaign map and timeline** that track which set you are on and your match history.
- **Rewards**: a prize wheel after a win, and "pity packs" after a loss.
- **Accounts** (email and password, or Google), signed up on a Duelist Kingdom
  invitation letter. Signed in, every series lives on the server, which rolls the
  packs, spins the wheel and checks each reward, so the rules can't be bent.
  Your medallion in the top bar opens the user area: add a photo (shrunk in the
  browser, kept in the database), which your rival sees in place of your initial.
- **Bot rivals**: a signed-in solo run can have a rival: Kaiba, Joey, Pegasus or Yami Yugi. It opens the same packs, spends its
  prizes, builds decks from what it pulls, and changes them when it keeps losing. Matches are played in the app.
- **Banlist**: decks in a run follow the real banlist of the set being played. Forbidden and limited cards are
  one copy, semi-limited two; only a ban won as a prize removes a card altogether.
- **Duo series**: invite a rival by duelist name or link. You share the set
  progression and banlist, each result waits for the rival to confirm, Snatch
  Steal copies a card from their binder, and a bell shows their moves live.
- **Guest play** with saves stored in the browser. Signing up (or in) offers to
  move them into the account.
- **Your data is yours**: the user area has "Download my data" (everything the
  server holds about you, as a JSON file: `GET /api/account/export`) and "Delete my
  account" (`POST /api/account/delete`, confirmed with your password). A guest has
  "Erase guest data" there instead. What's kept and why is on `/privacy`; the
  rules of the house are on `/terms`.
- A custom stone-and-parchment design with an animated guide character.

## Tech stack

| Area | Tools |
| --- | --- |
| App | Next.js 16 (App Router), React 19, TypeScript |
| Styling | Tailwind CSS, Framer Motion |
| Server | Fastify and MongoDB Atlas (transactions), live notifications over a WebSocket, game rules shared with the app in `shared/` |
| Data | [YGOPRODeck API](https://ygoprodeck.com/api-guide/) for cards and sets (mirrored into MongoDB for the server), localStorage for guest saves |
| Images | Cloudflare R2, with Node and Python scripts to fetch, crop and optimise artwork |
| Testing | Jest and React Testing Library (web), Vitest (shared, api), Playwright drivers |
| Code checks | TypeScript strict and type-aware ESLint in every package |
| Hosting | One Render service serves the site, `/api` and `/ws` ([render.yaml](render.yaml)) |

## Running it locally

The repo is an npm workspace (`shared/`, `api/`, `web/`), so install once from the root:

```bash
npm install            # every workspace
npm run dev -w web     # the app at http://localhost:3000
npm test               # every workspace's tests
npm run lint           # ESLint, every workspace
npm run typecheck      # TypeScript, every workspace
```

The server needs a MongoDB connection string. Copy `api/.env.example` to
`api/.env` (gitignored) and fill it in, then:

```bash
npm run sync-cards -w @ygo/api   # mirror YGOPRODeck sets and cards into MongoDB
npm run dev -w @ygo/api          # the API at http://localhost:4000
```

The title screen at `/` leads straight to the main menu, as a guest; sign up or sign in from there.
Google sign-in and outgoing email are optional and switched on by the `GOOGLE_*`
and `SMTP_*` settings in `api/.env.example`. Mail goes over Gmail SMTP; where the
host blocks the mail ports (Render's free plan does), it falls back to the same
Gmail account through the Gmail API over HTTPS, once `GMAIL_REFRESH_TOKEN` is set
(`npm run gmail-token -w @ygo/api` gets it). Any email that can't be sent is
logged as `email not sent`. Admins can open any set's packs; to
make yourself one, sign up, then:

```bash
npm run promote-admin -w @ygo/api -- <your email or duelist name>
```

To try it in a browser without touching your real database or sending any
email, run the API on a throwaway in-memory database with captured mail (it
copies the card data from `api/.env`'s database), then the web app pointed at it.
Two browser windows (one private) make two players for a duo series.

```bash
npm run test-server -w @ygo/api                                   # http://localhost:4100
NEXT_PUBLIC_API_URL=http://localhost:4100 npm run dev -w web      # then open http://localhost:3000
```

The Playwright drivers in [web/scripts/drivers/](web/scripts/drivers/README.md)
drive these flows end to end against that setup.

## How it's laid out

| Folder | What's in it |
| --- | --- |
| [web/](web/) | The Next.js app, built as a static export |
| [api/](api/) | The Fastify server: accounts, series, packs, rewards, duels |
| [shared/](shared/) | Rules, types and schemas used by both |
| [duel/](duel/) | The duel engine wrapper, the bot, and how bot rivals build decks ([duel/README.md](duel/README.md)) |

The UI reads and writes through one `GameRepository`
([web/src/lib/repo/types.ts](web/src/lib/repo/types.ts)): `LocalRepo` keeps a guest's save in
localStorage, and `RemoteRepo` calls the API for a signed-in player, where the server decides
packs and rewards.

## Deploying

Pushing to `main` runs [CI](.github/workflows/ci.yml) (lint, types, tests, build). Render deploys
the commit only once those checks pass (`autoDeployTrigger: checksPass` in
[render.yaml](render.yaml)). GitHub Pages only hosts a note that points to the live app.

## One id per card

A card can reach the app under several ids: YGOPRODeck answers the same card under
different ids depending on the query, gives alternate artworks ids of their own, and
its main id isn't always the official passcode. Everything the app keeps or compares
(collections, decks, bans, marks, rewards, pack pulls, duels) uses **one id per card:
the duel engine's passcode, the official Konami one**. `shared/src/card-ids.json` maps
every other id onto it, and `canonicalCardId` and friends in
[shared/src/card-ids.ts](shared/src/card-ids.ts) apply it where ids enter the app:
YGOPRODeck responses (`web/src/lib/api.ts`, `api/src/cards/sync.ts`), request bodies
(`CardIdSchema`), YDK files and browser saves. The server moves stored data onto the
one ids at startup whenever the table changes. A card the rules treat as another
(Harpie Lady 1 is "always treated as Harpie Lady") is still its own card and id.

Rebuild the table after updating the engine data or when YGOPRODeck adds cards:

```bash
npm run fetch-engine -w @ygo/api
npx tsx api/scripts/build-card-ids.ts
```

Practice games against the bot are played in the browser (the engine and the bot in a Web
Worker, from [duel/](duel/)), with the same engine data, which the browser fetches from R2. After
the engine data changes (a new pinned version in `fetch-engine`), upload it before deploying;
until it's there, the server plays practice games itself (slower), and logs that it's missing:

```bash
npx tsx web/scripts/engine/upload-engine.mjs
```

More detail on the architecture, pack logic and design system is in
[web/README.md](web/README.md) and
[web/src/data/pack_opening_rules.md](web/src/data/pack_opening_rules.md).

## Licence

The project's own code is under the [GNU AGPL, version 3 or later](LICENSE). What it
builds on, and what the licence doesn't cover (the cards themselves), is in
[NOTICE.md](NOTICE.md).

_Unofficial fan project. Not affiliated with or endorsed by Konami. Yu-Gi-Oh! is a
trademark of its owners. This is a non-commercial fan project._
