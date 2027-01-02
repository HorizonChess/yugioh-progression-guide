# duel: the engine wrapper, the bot, and the bot rivals' deck building

| Where | What |
| --- | --- |
| [src/session.ts](src/session.ts), [src/engine.ts](src/engine.ts) | A duel on ocgcore (WebAssembly), and the card scripts and data it needs |
| [src/net/](src/net/) | The trained bot: what it sees, the net, its look-ahead and its search for a win this turn |
| [src/bot.ts](src/bot.ts) | The hand-made bot: plays when the net can't be loaded, and is the yardstick the net is measured against |
| [src/deck/](src/deck/) | How a bot rival builds, keeps and changes its decks, and spends its prizes |

## The bot

Every level plays one neural net (`NET_BOT` in [web/src/lib/duel/net-bot.ts](../web/src/lib/duel/net-bot.ts), files in
`web/public/bot`), trained by self-play in a separate project (ygo-selfplay). It runs in the player's browser. It sees only
what a player would: its own cards (with what is left of its deck), the field, both Graveyards, and what the rival has shown.

- **Easy and Normal** overlook some of their Spells and Traps for a turn.
- **Hard** overlooks nothing, looks for a win this turn, and looks ahead as far as the device can: its likeliest moves are
  played on in copies of the duel against guesses of the hidden cards.

### The net playing now: `rivals-00001`

The net before it (`taught-00240`) taught for another round on the decks it has to pilot in a run: 2,279 duels (123,734
decisions, each corrected by look-ahead), 37.5% with decks the rivals built, 37.5% with placed tournament decks, 25% with the
earlier mix.

Against `taught-00240`, both playing the same decks with sides swapped, without look-ahead (2,500 deals):

| Sets | Won | Elo |
| --- | --- | --- |
| 1-19 | 51.8% ± 1.3 | +13 ± 9 |
| 20-49 | 51.3% ± 0.9 | +9 ± 6 |
| 50-81 | 53.3% ± 1.1 | +23 ± 8 |
| 82 on | 56.1% ± 1.5 | +42 ± 10 |
| All | 52.6% ± 0.6 | +18 ± 4 |

With look-ahead on both sides, as on Hard, the two came out level: 49.3% ± 1.1 over 751 deals, so what it gained without look-ahead doesn't show on Hard.

To replace it: export a snapshot with ygo-selfplay's `scripts/export-app-bot.ts`, then change the name in `net-bot.ts`, the
tests and the lab scripts (search for the old name). Elo here is on the lab's own scale, from bots playing bots; it says
nothing exact about people.

### Lessons from duels against people

Read a stored duel as the bot saw it with `api/scripts/review-duel.ts`. From a best of three in Legend of Blue Eyes (2027-01-02; Yugi won 2-1, much of it
his deck and his cheats):

| What he did | Why | Now |
|---|---|---|
| Ran 1550 ATK into the same face-up 1800 DEF wall turn after turn | The net rates attacking at 98%, "don't" near 0%, and the look-ahead only tries what the net gives 3% | Rated just under the best other move (`src/net/sense.ts`), so never by habit; the look-ahead still tries it, and makes it where it proves better. Monsters whose text speaks of battle, destruction or leaving the field are left to the net |
| Chained Earthshaker with two Earth monsters of its own against one Dark one: the player picked Earth | The net doesn't reckon with the rival choosing | Worth what the rival's better pick leaves (`shakerPair`): kept when that's a loss, and the best pair is named |
| Tributed the monster carrying Legendary Sword, not the weaker one beside it | The net isn't told which monster an Equip Spell is on | Ruled out between monsters without effects; the net itself still doesn't know |
| Forgot what a monster was once it was face-down again | The guesses drew a new card for every face-down one | Remembered while it stays on the field |
| Opened with 800 ATK monsters and field Spells that helped nobody | The builder undervalued attack in the first sets | The builder's `early` weights |
| Attacked unknown face-down monsters with his only good attacker (-450, -400) | A fair guess, but he doesn't weigh how many 1800-2000 DEF walls a set has | Open |
| Sat on Two-Pronged Attack and Sogen while losing game 1 | Not looked into yet | Open |

Worth teaching the net next time it is trained: what each Equip Spell is on, and face-down monsters already seen.

## Bot rivals: how they build decks

A rival (Kaiba, Joey, Pegasus or Yami Yugi) opens as many packs as the player, by the same rules, and builds only from what it pulled.
[api/src/game/rival.ts](../api/src/game/rival.ts) runs it on the server; the thinking is here.

1. **Reading the cards** ([profile.ts](src/deck/profile.ts)). Each card's Lua script says what it does (destroy, draw, search,
   revive...), what it works with, what it can't do without (a Ritual Monster's Spell, a partner by name, the card a monster
   destroys itself without) and what it costs its own side. There are no rules for single cards.
2. **Judging a whole deck** ([builder.ts](src/deck/builder.ts), `measure`). Never card by card: what a card is worth counts
   for as much as it can be used in *this* deck. On top come
   - its links: searchers with targets, fusions with their parts, Extra Deck monsters it can really make;
   - **company**: the partners and payoffs a card travelled with in real decks. A package counts once it's together;
   - the deck's shape: monsters, Tributes, Traps, and cards that get in each other's way;
   - cards waiting for a partner (a small price) and cards that will hardly ever have one (a large one);
   - monsters that only stand there, past the number people ran that year.
3. **The year** ([lore.ts](src/deck/lore.ts), [plans.ts](src/deck/plans.ts)). What was played, which kinds of decks placed and
   which cards kept company, by year, learned from 1,015 placed tournament decks (Format Library). Copies follow the banlist
   of the set being played: forbidden and limited cards are one copy, semi-limited two.
   **The game's phase** counts too (`earlyAt`, `SENSE.early`): in 2002 a deck is its biggest bodies and what strengthens them, and
   that fades fast as effects take over (half by the fourth set, nearly gone by 2004). A field Spell is worth what share of the monsters it suits
   (`fieldFit`: nothing under three in ten), and less with every other field Spell in the deck, as each takes the last one's place.
4. **Searching.** It starts from its best cards, from each kind of deck it has cards for, and from packages, then swaps
   single cards, pairs and whole packages for as long as the deck gets better.
5. **The weights** ([weights.ts](src/deck/weights.ts)) are learned from 43,135 duels between built decks: which of two decks won.
   `SENSE` is the small part set by hand.

Then [mind.ts](src/deck/mind.ts) plays the run: it keeps up to three different decks, trusts each more or less by its results,
switches away from one that keeps losing, and gives more worth to answers to what the player has shown it, most of all in
duels it lost. Prizes go through the same judgement: the card that betters its decks most (a missing partner counts), the ban that
hurts the player and not itself, a reroll for a set that did nothing for it.

### Measured

Decks from the same cards, the same bot on both sides, 3,000 duels on 180 collections each:

| Sets | Against the version before | Against the one before that |
| --- | --- | --- |
| 1-19 | 52.0% ± 2.3 | 50.3% ± 2.2 |
| 20-60 | 53.4% ± 1.5 | 51.9% ± 1.4 |
| 61 on | 65.7% ± 2.4 | 65.4% ± 2.1 |
| All | 56.4% ± 1.2 | 55.7% ± 1.2 |

(The second column's collections also helped choose the settings; the first's were new.)

Since then attack counts for much less, and cards that call on the Extra Deck bring what they call or stay out. Directly against
the version measured above (3,000 duels; these collections also helped choose how much attack should count): 54.2% ± 1.1, 54.3% in sets 1-19,
55.1% in 20-60 and 52.8% from 61 on, with 1.5 monsters a deck that only stand there instead of 5.

The game's phase and the field Spell rule, against the version before them (15 packs a set, 2,991 duels): 54.8% ± 3.4 in the first
set, 52.3% ± 3.4 in sets 2-3, 47.8% ± 3.7 in set 4, 52.0% ± 4.4 in sets 5-11. In sets 22-58, 105 of 106 pairs of decks were the same.

**Known limits.** The weights come from bots playing bots, where big attackers win more than they might against a person, even with their worth cut. Late
decks are often strong cards with a package or two, not a whole theme.

### Changing it

Scripts are in [api/scripts/deck-lab](../api/scripts/deck-lab). (`api/scripts/review-duel.ts` goes through a stored duel as the bot saw it.) `quick.ts` tries one idea in about a minute on saved
collections; only what wins there deserves a long run. `varied-pairs.ts` and `learn.ts` learn the weights, `lore.ts` reads the
tournament decks again, `against.ts` duels this
builder against an older copy of it on the sets you name, `first.ts` writes out the decks of many openings, `road.ts` with `web/scripts/drivers/draw-decks.mjs` draws decks along a run. Raise `BUILDER` in
`api/src/game/rival.ts` afterwards, so that rivals in running games think again.

## Shadow matches

New Game offers a bot rival as a *fair* or a *shadow* match (`series.rival.shadow`). In a shadow match all four play on Hard, and each
cheats in a way of their own. The player is never told when, but for one joke: in the duel's log, a draw Yugi
bent (`fated`) has a small "i", and pressing it plays a video about Pot of Greed (`web/src/components/duel/HeartVideo.tsx`).

| Rival | Cheat | Where |
|---|---|---|
| Yami Yugi | Only in a tough spot (below 4000 Life Points and behind on them, or facing a board that outclasses his by 2000 ATK or half his Life Points): twice a duel the card he needs is on top of his Deck as he draws, and twice a duel he draws one card more. At most one of these a turn, none on his first. | [src/shadow.ts](src/shadow.ts) `heartOfTheCards` |
| Pegasus | He sees the player's hand and Set cards: his look-ahead, and his search for a win, leave them as they are instead of guessing. The net isn't told: it never met such cards in training, and played worse for it. | `sees`, used in [src/bot-belief.ts](src/bot-belief.ts) |
| Joey | His coins fall well 75 times in 100 (the player's 40), his dice are the better of two, he wins rock-paper-scissors more often, opens the better of two boxes, takes the better of two spins, and his builder values cards that gamble. | `shadowSetup` and `bendTosses`; `api/src/duel/hub-rules.ts`; `api/src/game/rival.ts` |
| Kaiba | He buys three cards after every match, any printed by then, the ones his decks gain most from. In a duel he plays fair. | `api/src/game/rival.ts` `shop` |

What the cheats are worth, bots against a fair Hard bot, each with decks from packs of their own (ygo-selfplay `scripts/rivals-robin.ts`, no look-ahead,
8,640 duels in all): Kaiba won 70%, Yugi 61%, Joey 57%. Pegasus, measured with look-ahead and the same deck on both sides: 55.0% ± 2.5
(409 duels; 49.0% ± 2.5 over 414 when the net was told as well). That is about 100 points of Elo between them, so the game shows no ratings for them.

A duel is rebuilt from its answers (a reload, Back, the server checking it), so a cheat may depend on nothing but the duel: no clock, no
random numbers but the engine's. Changing what `shadow.ts` decides would break shadow matches under way: raise `Shadow.v` and keep the
old way for old ones. Tests: `api/test/shadow.test.ts`, `api/test/rival.test.ts`; in the browser, `web/scripts/drivers/rival-shadow.mjs`.
