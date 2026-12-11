import type { Engine } from './engine';

/*
 * The bot's side decking between games of a match (best of 3). A player sides in answers to what
 * the rival showed them, and takes out what does least against it. The bot does the same, from
 * what it saw (never the rival's hidden cards: `DuelSession.shown`):
 *
 * - The rival's threats: how much backrow they showed (Traps, and Spells that stay on the field), and
 *   how many big monsters (1900 ATK or more, or from the Extra Deck), per game.
 * - Each card's worth against that: a card that removes Spells and Traps is worth more the more
 *   backrow the rival showed; one that removes monsters, the more big monsters. Any other card is
 *   worth what it always is: a monster by its ATK (more with an effect), a Spell or Trap a middling amount.
 * - Swaps, best first: a side card that answers a real threat (`MIN_FIT`) in for the main card worth
 *   least, while the one coming in is clearly better (`MARGIN`), at most `MAX_SWAPS`, and never
 *   leaving fewer than `MIN_MONSTERS` monsters. Little seen, nothing swapped: the bot plays the deck it registered.
 *
 * It always starts again from the deck registered for the match (not the one last played), with all
 * it has seen in the match so far, so game 3 is sided from both games.
 */

export interface SideDeck { main: number[]; extra: number[]; side: number[] }

/** What a card answers on the rival's field, as far as its script shows. */
export interface Answers { backrow: boolean; monsters: boolean }

const TYPE_MONSTER = 0x1, TYPE_SPELL = 0x2, TYPE_TRAP = 0x4, TYPE_EFFECT = 0x20, TYPE_CONTINUOUS = 0x20000, TYPE_EQUIP = 0x40000, TYPE_FIELD = 0x80000;
const TYPE_EXTRA = 0x40 | 0x2000 | 0x800000 | 0x4000000;

const MAX_SWAPS = 6;
/** How much of a threat a card must answer to come in: half of "plenty" (1.5 backrow cards, or one big monster, a game). */
const MIN_FIT = 0.5;
const MARGIN = 0.15;
const MIN_MONSTERS = 14;

/** Reads what a card removes from the rival's field from its script. */
export function answersOf(engine: Engine, code: number): Answers {
    const script = engine.readScript(`c${code}.lua`) ?? '';
    const harms = /CATEGORY_(DESTROY|REMOVE|TOHAND|TODECK|TOGRAVE|CONTROL)/.test(script);
    const spellTraps = /IsSpellTrap|TYPE_SPELL\s*[+|]\s*TYPE_TRAP|TYPE_TRAP\s*[+|]\s*TYPE_SPELL/.test(script);
    const onField = /LOCATION_ONFIELD|LOCATION_SZONE/.test(script);
    // Jinzo, Royal Decree: the rival's Traps can't be used.
    const stopsTraps = /TYPE_TRAP/.test(script) && /EFFECT_(DISABLE|CANNOT_TRIGGER|CANNOT_ACTIVATE)\b/.test(script) && !/CATEGORY_/.test(script);
    const backrow = (harms && spellTraps && onField) || stopsTraps;
    // Removal that reaches the rival's monsters: their Monster Zones named (`0,LOCATION_MZONE`, both
    // players' zones, a target the rival controls), or a Trap that answers an attack or a summon.
    const answersMonsters = /(?:0|LOCATION_MZONE|LOCATION_ONFIELD),\s*(?:LOCATION_MZONE|LOCATION_ONFIELD)|IsControler\(1-tp\)|EVENT_ATTACK_ANNOUNCE|EVENT_BE_BATTLE_TARGET|EVENT_(SPSUMMON|FLIP_SUMMON|SUMMON)_SUCCESS/.test(script);
    // A card that only ever picks Spells and Traps (Mystical Space Typhoon on "a card on the field") isn't monster removal.
    const onlySpellTraps = spellTraps && !/LOCATION_MZONE|IsMonster|TYPE_MONSTER|EVENT_ATTACK_ANNOUNCE|EVENT_BE_BATTLE_TARGET/.test(script);
    const monsters = harms && !/CATEGORY_SEARCH/.test(script) && answersMonsters && !onlySpellTraps;
    return { backrow, monsters };
}

/** How much of each threat the rival showed, from 0 (none) to 1 (plenty), over the games played. */
export function threatsOf(engine: Engine, shown: readonly number[], games: number): { backrow: number; monsters: number } {
    let backrow = 0, monsters = 0;
    for (const code of shown) {
        const card = engine.cardData(code);
        if (!card) continue;
        if (card.type & TYPE_TRAP || (card.type & TYPE_SPELL && card.type & (TYPE_CONTINUOUS | TYPE_EQUIP | TYPE_FIELD))) backrow++;
        else if (card.type & TYPE_MONSTER && (card.attack >= 1900 || card.type & TYPE_EXTRA)) monsters++;
    }
    const per = Math.max(games, 1);
    return { backrow: Math.min(1, backrow / per / 3), monsters: Math.min(1, monsters / per / 2) };
}

/** The bot's deck for the next game: `registered` with its side deck swapped in against what the rival showed. */
export function sideDeck(engine: Engine, registered: SideDeck, shown: readonly number[], games: number): SideDeck {
    const deck: SideDeck = { main: [...registered.main], extra: [...registered.extra], side: [...registered.side] };
    if (!deck.side.length || !shown.length) return deck;
    const threats = threatsOf(engine, shown, games);
    const fit = (code: number) => {
        const a = answersOf(engine, code);
        return (a.backrow ? threats.backrow : 0) + (a.monsters ? threats.monsters : 0);
    };
    const isMonster = (code: number) => ((engine.cardData(code)?.type ?? 0) & TYPE_MONSTER) !== 0;
    /** What a card does against this rival, or (for any other card) what it's worth anyway. */
    const worth = (code: number) => {
        const f = fit(code);
        if (f > 0) return 0.4 + f;
        const card = engine.cardData(code);
        if (!card) return 0;
        // A monster by its ATK, and more for an effect (Man-Eater Bug is worth more than its 450 ATK).
        return card.type & TYPE_MONSTER ? 0.2 + Math.min(card.attack, 3000) / 6000 + (card.type & TYPE_EFFECT ? 0.15 : 0) : 0.45;
    };
    // Only cards that answer something come in; Extra Deck monsters stay where they are.
    const candidates = deck.side.filter((c) => !engine.isExtra(c) && fit(c) >= MIN_FIT).sort((a, b) => fit(b) - fit(a));
    let swaps = 0;
    for (const incoming of candidates) {
        if (swaps >= MAX_SWAPS) break;
        const monsters = deck.main.filter(isMonster).length;
        const out = deck.main
            .map((code, i) => ({ code, i, worth: worth(code) }))
            // Never below the monsters a deck needs: a monster goes out only for a monster, or with plenty left.
            .filter((x) => !isMonster(x.code) || isMonster(incoming) || monsters > MIN_MONSTERS)
            .sort((a, b) => a.worth - b.worth)[0];
        if (!out || 0.4 + fit(incoming) < out.worth + MARGIN) continue;
        deck.main[out.i] = incoming;
        deck.side.splice(deck.side.indexOf(incoming), 1, out.code);
        swaps++;
    }
    return deck;
}
