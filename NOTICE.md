# Notice

YGO Progression Road is an unofficial, non-commercial fan game for playing Yu-Gi-Oh! progression series. It is not
affiliated with or endorsed by Konami. Yu-Gi-Oh! is a trademark of its owners.

## This project's code

The project's own code (everything in this repository that isn't listed below) is
offered under the GNU Affero General Public License, version 3 or (at your option) any
later version: `AGPL-3.0-or-later`. The full text is in [LICENSE](LICENSE).

The licence asks that anyone who runs a changed version as a network service offers its
users the source. The running app links to this repository from its menu and its Terms
page.

## What it builds on

- **Card scripts**: the [ProjectIgnis card scripts](https://github.com/ProjectIgnis/CardScripts),
  under AGPL-3.0. The server and the browser run them to play duels; they are fetched at
  build time (`npm run fetch-engine -w @ygo/api`) and are not part of this repository.
- **Duel engine**: the EDOPro core ([edo9300/ygopro-core](https://github.com/edo9300/ygopro-core)),
  used through the `ocgcore-wasm` package.
- **Card data**: the [YGOPRODeck API](https://ygoprodeck.com/api-guide/).
- **Music and card sounds**: recordings by Spring Spring, SubspaceAudio (Juhani Junkala),
  cynicmusic and Kenney, all CC0; see [web/public/sounds/CREDITS.md](web/public/sounds/CREDITS.md).
- Other libraries are listed in each workspace's `package.json`, each under its own licence.

## What the licence does not cover

All Yu-Gi-Oh! card names, card text and artwork belong to their owners (Konami,
Studio Dice, Shueisha). They are **not** covered by the AGPL licence above, and nothing
here grants any right to them. Rights holders who want something taken down can write to
the contact address on the app's Terms page.
