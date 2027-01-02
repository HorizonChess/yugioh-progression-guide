# What the duel decides on its own

The rules engine (EDOPro's ocgcore) runs the duel and knows every card's text. The app only decides
**when to ask the player** and **how to answer questions that aren't really choices**. Everything
it decides for a player is listed here, with the reason and the card it came from. Yu-Gi-Oh is
card-text specific: a rule here should hold for every card it touches, and when one doesn't, it is
recorded under *Open* until it's made exact.

A duel is rebuilt by replaying its answers, so a change to what the server answers by itself is
tied to a rules number (`DuelSetup.rules`, `DUEL_RULES` in session.ts). Duels already underway
keep the rules they started with.

## Answered for the player (server, `autoAnswer` in session.ts)

| Question | What happens | Why | Since |
|---|---|---|---|
| A zone, when there's only one way to fill it | Filled | No choice to make | 1 |
| A zone, otherwise | **The player picks** (the bot takes the middle-most) | Zones matter (Ojama Trio, column effects) | 1 |
| Respond, with nothing that can legally respond | Passed | No choice to make | 1 |
| One mandatory effect (Ekibyo Drakmord destroying its monster) | It activates | "Must" is no choice | 2 |
| Several copies of **the same** mandatory effect at once (two Masks of the Accursed in a Standby Phase) | Chained in any order | Every order comes to the same thing | 3 |
| Several **different** mandatory effects at once | **The player picks the order**, told that all of them happen | The order can matter (the rules let the player choose) | — |
| One mandatory effect listed with cards that could be activated first (Imperial Order's upkeep in a Standby Phase, with Waboku Set) | **The page** lets the effect happen, unless the player asked to be stopped at every chance (or in Draw and Standby Phases); the Set cards are offered again right after | The engine asks both as one forced question, but only the upkeep must happen. Acting before it is a real (rare) choice, so it's kept for "at every chance" | — |

In a forced question the server marks what must happen (`must` on a chain option): never a Set card
or a card in the hand (those are activations), nor a face-up card whose script has only optional
effects for a phase (`mandatoryInPhase` in engine.ts). When that would leave nothing marked, the
whole list is taken as the engine gave it.

## When a player is asked to respond (server, `SELECT_CHAIN` in `ask`)

The engine offers only what's legal at that moment and gives priority by the rules: after a card is
activated, the other player gets the first chance to respond. One question per moment lists every
card that can be used then; none comes if there's nothing. In the default setting ("Ask me to
respond: when it matters", as Master Duel's *Auto*) a moment is asked about:

- **With a chain going**: whenever you can add to it. Its newest link is the rival's (respond to it),
  or yours once the rival passed (chain another card of yours on top).
- **Without a chain, on your own turn**: not asked. Cards you can use then are offered as actions
  (tap the card), like an attack.
- **Without a chain, on the rival's turn**: after the rival's play, when the engine flags a card of
  yours as made for that moment (Trap Hole on a summon).
- **A card that answers what just happened** (Michizure when your monster goes to the Graveyard,
  Torrential Tribute on a summon): always asked, on either player's turn and whoever played last.
  That moment is the card's only chance, unlike a card usable at any time. Which cards these are
  is read from their scripts (`answersEvents` in engine.ts): an activation or Quick Effect that
  waits for an event. The question names what happened: "Your Celtic Guardian was sent to the
  Graveyard. Activate a card?"
- **In a battle's damage step**: once per card per attack, right before damage calculation (Reinforcements).
  The window at the very start of the damage step isn't asked: anything usable then is still usable
  just before damage calculation. A card usable only *during* damage calculation (Injection Fairy
  Lily) is asked then. Copies of one card share one question.
- **Optional triggers** ("you can…", Sangan, Witch of the Black Forest) are asked as a yes/no of
  their own when one triggers alone. With others at the same moment, the engine offers it in a chain
  window instead (Black Luster Soldier's second attack, as the face-down Magician of Faith it attacked
  flips and goes on the chain first). That window is its only chance, so it's always asked, and
  as that card's effect: "Use Black Luster Soldier's effect: Attack again?", not "Respond to
  Magician of Faith?" (`optionalTrigger` in engine.ts; the prompt's `trigger`).

"Ask me to respond: also in Draw and Standby Phases" asks as "when it matters", and also once in
each Draw and Standby Phase (yours and the rival's) where a card of yours could be activated. There
are no actions in those phases, so otherwise nothing could be used then (Waboku Set, used in the
rival's Standby Phase). A phase has more than one window (the Draw Phase has two): saying No to one
passes the rest of that phase. When one mandatory effect comes with cards that could be activated
first (an upkeep), the question is shown in those phases rather than resolved on its own.

"Ask me to respond: at every chance" (Master Duel's *ON*) asks at every moment a card could be used.

The duel menu steps through the three; the choice is kept in the browser (`duel-prefs.ts`) and
applied by the page (`useDuel`): the server marks the windows (`quiet`), the page passes them.

How it's asked (page, `DuelScreen`): first a plain **Yes / No**, saying what's happening. With a chain
going: "Respond to Mirror Force?", or "Chain another card?" on top of your own. Without one, the
moment comes from the engine's own timing for the window, with the cards involved (`askFor` in
session.ts): "Practice Bot's Gemini Elf declared an attack on your Celtic Guardian. Respond?",
"Damage calculation: your Injection Fairy Lily battles Practice Bot's Gemini Elf. Activate a card?",
"Practice Bot's End Phase. Activate a card?". "Respond?" after the rival's play, "Activate a card?"
otherwise. Yes: the cards you can use now glow; tap one to pick it up
and choose **Activate** (or **Details** to read it) over it, or Back to the Yes / No. Only a card that
can't be tapped where it lies (in a Graveyard, banished) is offered as a button. Several mandatory
effects at once skip the Yes / No (none can be skipped): their cards glow and you pick the order.
A question you've answered stays up only until the reply arrives, never through the animations
before the next one.

## Taking a move back (server, `backAnswers`; page, "Back")

A move still being set up (its zone, its position, its Tributes) can be taken back until anything of
it shows on the board: the duel is rebuilt from the answers before it. After that it's played.

## Matches: best of 3 (hub.ts; page, `PreGame`)

A duel against the rival or the bot is a game of a match. Solo practice is a single game.

- **Game 1** opens with rock-paper-scissors (a tie is thrown again); its winner chooses to go first
  or second. The bot throws at random and, winning, goes first.
- **Games 2 and 3**: both players may side deck, and the loser of the last game chooses who goes
  first (the rulebook's rule). After a drawn game a coin picks who chooses.
- **Side decking** moves cards between the parts of the deck registered for the match (main, Extra,
  side). Each part must end the size it started, and only Extra Deck monsters go in the Extra
  Deck. It starts from the deck as last played. The bot never side decks.
- **The match is decided** at two wins, or by the lead after three games (level: a draw, and
  nothing is booked). Only then is the series booked, once.
- **Surrender** on the board gives up the game being played. Before a game starts, giving up gives
  up the match. Calling a duel off calls the whole match off.
- Each game is a duel document of its own (setup, answers), linked by `match` and `next`.

## Calling a duel off (server, `callOff`; page, the duel menu)

Against a rival, stopping without a winner takes both players. One asks from the duel menu; the
other is asked on the board (and in the bell, if they aren't looking) and agrees or keeps dueling.
The one who asked can take it back. Agreed: the duel ends with no winner, nothing is recorded on
the series, and either can challenge again. The request is stored with the duel. A rival who
leaves it unanswered for a day, with the next move theirs, can't hold the duel up: the one who
asked can then end it without them (`AWAY_MS`, `callOffAlone`), again with nothing recorded. Practice needs
no one's leave: Surrender ends it, and records nothing.

## Reconnecting (server, `framesSince`)

A page that lost its connection (a phone put away mid-turn) is shown what it missed when it comes
back: the moves play out and are in the log. If too much happened (over 300 steps) or the duel was
rebuilt meanwhile, it gets the board as it stands.

## When the engine itself fails (hub.ts, `recover`)

A rule or script error is reported by the engine and the duel goes on. The engine's own WASM core
failing is different: it stays broken for every duel on the server. Known cause: a Double Spell in
each Graveyard (each checks whether the other could be activated, without end, until the core's
stack runs out). The server then starts a new core, drops the duels in memory and rebuilds each
from storage as its players act; the move that set it off isn't made, and its player is told so.

## Practice games on the device (hub.ts `record`; web/src/lib/duel)

A practice game (against the bot, or solo) is played in the player's browser: the engine and the
bot run in a Web Worker (`duel.worker.ts`), with the same card scripts the server has, fetched from
R2 (`engine/<data id>/`, see `web/scripts/engine/upload-engine.mjs`). The server sets the game up
(the decks as played at the set's date, the seed), then only keeps what the page sends: the answers
as they're given, so a reload or a bug report has the whole game, and at the end how it ended, which
it books as told. That's on trust, and only ever touches the player's own run: practice isn't booked on
a series at all, and a match against the bot rival of a solo run counts in that run alone. Duels between two players, and
practice games begun before this, are played on the server. So are practice games while the engine
data of the server's version isn't on R2 (its `done.json`, checked with a HEAD request; once found
it's kept, else asked again a minute later): a deploy before the upload slows practice down rather
than breaking it.

The worker's duel stops before each decision the bot has to think about (`pauseForBot`): what has
happened is shown first, then the bot thinks. So a player's move shows at once, and the bot's turn
plays out as it goes rather than all at the end. (On the server the bot decides inline, before
anything is sent.)

## The practice bot (duel/src: bot.ts, bot-sim.ts, bot-eval.ts)

The player picks how well the bot plays: **Easy**, **Normal** (the default) or **Hard**. Under every
level is the same plain play: summon the strongest monster, attack what it can beat, and point an
effect at the side it's meant for, read from the engine's hint for the pick ("select a card to
destroy" picks the rival's cards; a cost, the bot's own least).

Before each play, chance to respond, "use this effect?" and choice of target, the bot tries it in a
copy of the duel (rebuilt from the seed and answers, about 15-20 ms) and scores the board that comes
of it. It never makes a play that scores worse than doing nothing, at any level: Mystical Space
Typhoon with only its own Set cards to hit, Dark Hole while it's ahead on the field, a Flip of
Man-Eater Bug with no rival monster for it to destroy. A mandatory effect it can't avoid (its
Man-Eater Bug flipped by the rival's attack, with no rival monster) still hits its own card.

Always, at every level:
- **Flip monsters are Set**, never Normal Summoned (their effect comes when flipped).
- **Walls are Set** (low ATK, DEF well above it, no effect wanting it face-up: Mystical Elf, Giant
  Soldier of Stone), unless its attack would end the duel.

The score (bot-eval.ts) counts cards in hand, Set cards, monsters (their own ATK and DEF, plus Equip
Spells and lasting effects: a boost until the end of the turn counts only in battle), and Life
Points (the last 2000 twice). A monster the rival's face-up monsters beat counts as partly lost, and
so does a weak face-up Attack Position monster, for what the rival may summon next turn.

| Level | Plays | Responds | Face-down monsters taken as | Else |
|---|---|---|---|---|
| Easy | the first sound play, and half its turns overlooks the cards in its hand | with what plain play would use, if sound | 1000 | says yes to every effect |
| Normal | the best-scoring play | when it pays (by 60) | 1400 | weighs "use it?", options and single targets |
| Hard | the best, looking on to the end of its Main Phase (Change of Heart, then a Tribute) | when it pays well (by 300: traps kept for a better moment) | 1500, and holds back from them while 2+ Set cards wait | as Normal |

It plays from what a player at the table could see. The copy of the duel holds what it can't know,
so in the copy the rival never responds, and the score only reads the bot's view of the board: the
rival's hand, deck and Set cards stay hidden. (A draw in the copy, or a flip it causes, shows the
card the copy turns up: a small leak, not used to aim at hidden cards.)

`plain` (no copies) is for tests of the duel server only. `scripts/bot-lab` plays bots against
each other headless (`match.ts`, `trace.ts`) and flags any harmful pick of the bot's own card.

## Duelists from the anime (shared/src/duel/duelists.ts; page, `OpponentPicker`)

Besides the practice bot (a mirror of your deck at the level you pick), you can practice against
the anime's duelists, chosen as on chess.com: each has a sprite, a level of their own
(Easy, Normal or Hard, the bot underneath) and their deck in one or more eras of the show. The
decks are fans' rebuilds from YGOPRODeck's "Anime Decks", picked for being faithful and made only
of cards out in the TCG before the cutoff; `api/scripts/build-duelists.ts` fetches and checks them
(every card one the engine plays, under its one id; at most three copies) into
`duelist-decks.json`. Anime cards were mostly printed years after the show, so a duelist always
plays their deck as listed, whatever set the series has reached: the level is what makes them
easier or harder. The bot never side-decks.

## Ordering cards and removing counters (rules 4)

- **Ordering cards** (`SORT_CARD`, Spellbook Organization: "place them on top of the Deck in any
  order"): a player taps the cards in order, numbered as they go; the first goes on top. The bot
  keeps the engine's order. (ocgcore-wasm writes a count byte before the answer that the engine
  doesn't read; `forEngine` in session.ts works around it.)
- **Removing counters** (`SELECT_COUNTER`): when there's more than one way to take them, a player
  picks from the ways ("2 from Breaker, 1 from Royal Magical Library"). Otherwise, and for the
  bot, they come from the first cards listed.
- Duels started under rules 3 or earlier keep the old answers, so their replays still land.

## Cards the board treats by name, and what it shows that the engine only reports

- **Question** ("your opponent declares the first monster in your Graveyard", from memory): while
  it is on the chain its controller's Graveyard is closed to the rival. The server sends those
  cards without names (in the view and in any question), and the page shuts the log too.
  The engine only asks for a card name; the "can't look" is the card's text, kept here.
- **Declaring a card** (Question, Mind Crush, Prohibition): typed and picked from the matching
  cards, limited to the kind the effect asks for when it's one kind. The pick goes by passcode.
- **A choice between options** is titled by what the card said it's for ("Declare 1 card type",
  Reversal Quiz), else "Choose one"; every such question shows the card that asks.
- **Life Points set outright** (Reversal Quiz swapping them) are an event: the new total rises
  from the counter and the log says what it was.
- **Leaving the field for the Graveyard**: the log says how. Only a card that was destroyed "was
  destroyed"; a Tribute "was Tributed", a material "was used as material", anything else "was sent
  to the Graveyard". Its break on the board is the same for all.
- **Decks turned over** (Convulsion of Nature): each Deck's top card is in the view for both
  players, and can be read like any face-up card.
- **A hand shuffled** closes up and fans out again, and the log says so.

## Open: still decided for the player without reading the card

- **Rock-paper-scissors** (`ROCK_PAPER_SCISSORS`): always the same hand. Fine for deciding who
  goes first; a card that plays it would need the real choice.

## Checked

`test/duel-chaos.test.ts` plays whole duels with tokens (Scapegoat, Fiend's Sanctuary, Ojama Trio),
Fusion and Ritual Summons, coins and dice, flips, control changes, discards and negation, every
question answered at random through the screens a player sees: nothing may get stuck, every token
carries its name, and every replay lands where the duel is. `GAMES=200` for a long run (200 passed).
