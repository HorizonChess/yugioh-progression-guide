import { copiesAllowed } from '@ygo/shared';
import type { Engine } from '../engine';
import { bestAdditions, buildMany, poolOf, shared, traitsOf, TRAITS, varied, type BuiltDeck, type DeckWeights, type When } from './builder';
import { EXTRA_TYPES, T, profileOf } from './profile';

/*
 * The rival's judgement over a whole run, the way a player has it:
 *
 * - It keeps a few different decks. Every set it opens, each is improved with what's new, and a better idea
 *   can take the place of the weakest.
 * - It remembers how each has done. A win makes it trust a deck more, a loss less, two in a row much less, so
 *   a deck that keeps losing is put away for another (and can come back once it's better).
 * - It remembers what its rival showed it, most of all in the duels it lost, and values answers to that more:
 *   Spell and Trap removal against a wall of Set cards, monster removal against big monsters, and so on.
 * - Prizes are weighed the same way: the card that betters its decks most, the ban that hurts its rival and not itself.
 *
 * It only ever knows what a player would: its own cards, and the ones its rival has shown in their duels.
 */

export interface MindDeck extends BuiltDeck {
    id: string;
    /** What the builder thought of it when it was last built. */
    score: number;
    won: number;
    lost: number;
    /** How much its results speak for it (or against it), fading as it changes. */
    trust: number;
    /** Losses in a row. */
    losing: number;
}

export interface Mind {
    decks: MindDeck[];
    /** The deck it plays now. */
    playing: string | null;
    /** What the rival has shown, by passcode: how often, weighted to the latest duels and to the ones it lost. */
    seen: Record<string, number>;
    /** How many duels that comes from (weighted the same). */
    duels: number;
}

export const newMind = (): Mind => ({ decks: [], playing: null, seen: {}, duels: 0 });

/** How many decks it keeps. */
export const DECKS_KEPT = 3;
/** What a result is worth to its trust in a deck, on the builder's scale (the log-odds of winning a duel). */
const WIN = 0.25, LOSS = 0.4, LOSING_RUN = 0.35;
/** It would rather stay with the deck it knows, by this much. */
const HABIT = 0.15;
const FADE = 0.7;

export interface Thinking {
    weights: DeckWeights;
    rng: () => number;
    breathe?: () => Promise<void>;
    /** The time it plays in, and the banlist then (`whenOf`). */
    when?: When;
    /** Coins and dice lean its way (Joey in a shadow match): cards that gamble are worth more to it. */
    lucky?: boolean;
}

/** What a card that gambles is worth more to one whose luck holds, on the builder's scale: about what a good removal card is over a plain one. */
const LUCK = 0.15;
function lucky(engine: Engine, weights: DeckWeights, codes: Iterable<number>): DeckWeights {
    const cards = { ...weights.cards };
    for (const c of codes) {
        const p = profileOf(engine, c);
        if (p?.gamble) cards[p.canon] = (weights.cards[p.canon] ?? 0) + LUCK;
    }
    return { ...weights, cards };
}

/** What a pile of cards is worth to it: its ten best, by themselves. */
export function haul(engine: Engine, codes: readonly number[], { weights, when, lucky: luck }: Thinking): number {
    const w = luck ? lucky(engine, weights, codes) : weights;
    return [...new Set(codes)].map((c) => worthOf(engine, c, w, when?.year)).filter(Number.isFinite).sort((a, b) => b - a).slice(0, 10).reduce((a, b) => a + b, 0);
}

/** How much of each threat the rival has shown, 0 (none) to 1 (plenty). */
export function threats(engine: Engine, mind: Mind): { backrow: number; big: number; many: number; effects: number } {
    const per = Math.max(1, mind.duels);
    let backrow = 0, big = 0, monsters = 0, effects = 0;
    for (const [code, n] of Object.entries(mind.seen)) {
        const p = profileOf(engine, Number(code));
        if (!p) continue;
        if (p.type & T.TRAP || (p.type & T.SPELL && p.type & (T.CONTINUOUS | T.EQUIP | T.FIELD))) backrow += n;
        if (!(p.type & T.MONSTER)) continue;
        monsters += n;
        if (p.atk >= 2000 || p.type & EXTRA_TYPES) big += n;
        if (p.does.removal || p.does.negate || p.does.steal || p.does.answers) effects += n;
    }
    const share = (x: number, plenty: number) => Math.min(1, x / per / plenty);
    return { backrow: share(backrow, 4), big: share(big, 3), many: share(monsters, 9), effects: share(effects, 4) };
}

/** What cards are worth against this rival: the learned values, with more for what answers what they've shown. */
export function against(engine: Engine, mind: Mind, weights: DeckWeights): DeckWeights {
    if (!mind.duels) return weights;
    // Little seen, little changed: full weight after about three duels.
    const sure = Math.min(1, mind.duels / 3), t = threats(engine, mind);
    const plus: Partial<Record<(typeof TRAITS)[number], number>> = {
        backrow: 0.12 * t.backrow - 0.05 * (1 - t.backrow),
        removalMonster: 0.06 * t.big, removalSpell: 0.08 * t.big, removalTrap: 0.08 * t.big, steal: 0.08 * t.big,
        wipe: 0.1 * t.many, stall: 0.05 * t.big, negate: 0.06 * t.effects,
    };
    return { ...weights, traits: { ...weights.traits, ...Object.fromEntries(Object.entries(plus).map(([k, v]) => [k, (weights.traits[k] ?? 0) + v! * sure])) } };
}

/** What it expects of a deck: how good it looks, and how it has done. */
const hopes = (d: MindDeck, playing: string | null) => d.score + d.trust - (d.losing >= 2 ? LOSING_RUN * (d.losing - 1) : 0) + (d.id === playing ? HABIT : 0);

/** The deck it plays next. */
export function chooseDeck(mind: Mind): MindDeck | null {
    let best: MindDeck | null = null;
    for (const d of mind.decks) if (!best || hopes(d, mind.playing) > hopes(best, mind.playing)) best = d;
    return best;
}

/** After its cards, the banlist or what it knows of its rival changed: its decks improved, new ideas weighed, the deck for the next duel picked. */
export async function rethink(engine: Engine, mind: Mind, owned: ReadonlyMap<number, number>, banned: ReadonlySet<number>, { weights: plain, rng, breathe, when, lucky: luck }: Thinking): Promise<Mind> {
    await prepare(engine, owned.keys(), breathe);
    const weights = luck ? lucky(engine, plain, owned.keys()) : plain;
    const pool = poolOf(engine, owned, banned, when);
    const built = await buildMany(pool, { weights: against(engine, mind, weights), rng, decks: mind.decks.map((d) => d.main), starts: 10, keep: 8 }, breathe);
    if (!built.length) return { ...mind, decks: [], playing: null };
    const decks = built.map(({ was, ...deck }): MindDeck => {
        const old = was === undefined ? undefined : mind.decks[was];
        if (!old) return { ...deck, id: Math.floor(rng() * 2 ** 40).toString(36), won: 0, lost: 0, trust: 0, losing: 0 };
        // What its results said counts less, the more of it has changed since.
        const same = shared(old.main, deck.main) / Math.max(1, deck.main.length);
        return { ...deck, id: old.id, won: old.won, lost: old.lost, trust: old.trust * same, losing: same < 0.8 ? 0 : old.losing };
    });
    const next: Mind = { ...mind, decks: varied(decks.sort((a, b) => hopes(b, mind.playing) - hopes(a, mind.playing)), DECKS_KEPT) };
    return { ...next, playing: chooseDeck(next)?.id ?? null };
}

/** A match is over: how the deck did, and the cards the rival showed in it. */
export function learnFrom(mind: Mind, deckId: string, won: boolean, shown: readonly number[], games = 1): Mind {
    const decks = mind.decks.map((d) => (d.id !== deckId ? d : won
        ? { ...d, won: d.won + 1, trust: Math.min(1, d.trust + WIN), losing: 0 }
        : { ...d, lost: d.lost + 1, trust: Math.max(-1.5, d.trust - LOSS), losing: d.losing + 1 }));
    // What beat it is remembered best.
    const weight = won ? 1 : 2, seen: Record<string, number> = {};
    for (const [c, n] of Object.entries(mind.seen)) if (n * FADE > 0.05) seen[c] = n * FADE;
    for (const c of shown) seen[c] = (seen[c] ?? 0) + weight / Math.max(1, games);
    const next = { ...mind, decks, seen, duels: mind.duels * FADE + weight };
    return { ...next, playing: chooseDeck(next)?.id ?? null };
}

const plus = (owned: ReadonlyMap<number, number>, extra: Iterable<number>) => {
    const out = new Map(owned);
    for (const c of extra) out.set(c, (out.get(c) ?? 0) + 1);
    return out;
};

/** Reads a lot of cards a few at a time. */
async function prepare(engine: Engine, codes: Iterable<number>, breathe?: () => Promise<void>) {
    let n = 0;
    for (const c of codes) {
        profileOf(engine, c);
        if (++n % 20 === 0) await breathe?.();
    }
}

/** A card's own worth, for a first cut of a long list. */
function worthOf(engine: Engine, code: number, w: DeckWeights, now?: number): number {
    const p = profileOf(engine, code);
    if (!p) return -Infinity;
    const t = traitsOf(p, now);
    return TRAITS.reduce((s, k) => s + t[k] * (w.traits[k] ?? 0), w.cards[p.canon] ?? 0);
}

/** How many copies of a card it may play. */
const most = (when: When | undefined, code: number) => (when?.limits ? copiesAllowed(when.limits, code) : 3);

/** The most cards given a real look; a longer list is cut by what each is worth and who it works with. */
const LOOKED_AT = 60;

/** Which of `candidates` to take (a wildcard, or a copy of a rival's card): the one that betters its decks most. */
export async function pickCard(engine: Engine, mind: Mind, owned: ReadonlyMap<number, number>, banned: ReadonlySet<number>, candidates: readonly number[], { weights: plain, rng, breathe, when, lucky: luck }: Thinking): Promise<number | null> {
    const may = [...new Set(candidates)].filter((c) => !banned.has(c) && (owned.get(c) ?? 0) < most(when, c));
    await prepare(engine, may, breathe);
    const weights = luck ? lucky(engine, plain, [...owned.keys(), ...may]) : plain;
    const w = against(engine, mind, weights);
    const known = may.filter((c) => profileOf(engine, c));
    if (!known.length) return candidates.find((c) => !banned.has(c)) ?? candidates[0] ?? null;
    let list = known;
    if (known.length > LOOKED_AT) {
        // The cards its own look for count for more: the missing half of something.
        const wanted = new Map<number, number>();
        const mine = [...owned.keys()].map((c) => profileOf(engine, c)).filter((p) => p !== null);
        const named = new Set(mine.flatMap((p) => p.links.flatMap((l) => l.any.flatMap((c) => c.codes ?? []))));
        for (const c of known) wanted.set(c, worthOf(engine, c, w, when?.year) + (named.has(profileOf(engine, c)!.canon) ? 0.3 : 0));
        list = [...known].sort((a, b) => wanted.get(b)! - wanted.get(a)!).slice(0, LOOKED_AT);
    }
    const pool = poolOf(engine, plus(owned, list), banned, when);
    const ranked = await bestAdditions(pool, mind.decks.map((d) => d.main), list, { weights: w, rng }, breathe);
    return ranked[0]?.code ?? null;
}

/**
 * The card to ban: what its rival has shown and is worth most to them, unless it hurts its own decks more. With
 * nothing seen yet, the strongest of `others` (cards that exist by now) it doesn't play itself.
 */
export function pickBan(engine: Engine, mind: Mind, may: (code: number) => boolean, others: readonly number[], weights: DeckWeights, when?: When): number | null {
    const mine = new Map<number, number>();
    for (const d of mind.decks) for (const c of d.main.concat(d.extra)) mine.set(c, Math.max(mine.get(c) ?? 0, d.main.filter((x) => x === c).length || 1));
    const cost = (c: number) => (mine.get(c) ?? 0) * Math.max(0.1, worthOf(engine, c, weights, when?.year));
    let best: number | null = null, top = 0;
    for (const [code, n] of Object.entries(mind.seen)) {
        const c = Number(code);
        if (!may(c)) continue;
        // An Extra Deck monster's worth isn't in the learned values: its ATK says it.
        const p = profileOf(engine, c), worth = p?.extra ? Math.max(0.1, (p.atk - 1600) / 2000) : worthOf(engine, c, weights, when?.year);
        const gain = Math.max(0.02, worth + 0.1) * Math.min(2, (n / Math.max(1, mind.duels)) * 2) - cost(c);
        if (gain > top) [best, top] = [c, gain];
    }
    if (best !== null) return best;
    return [...others].filter((c) => may(c) && !mine.has(c)).sort((a, b) => worthOf(engine, b, weights, when?.year) - worthOf(engine, a, weights, when?.year))[0] ?? null;
}

/** The banned card to free: what it gains from having it back, less what its rival does (if they've shown it). Null: none is worth it yet. */
export function pickUnban(engine: Engine, mind: Mind, owned: ReadonlyMap<number, number>, banned: readonly number[], weights: DeckWeights, when?: When): number | null {
    // Worth is only ever more or less than another card's: here, than the middling card of the deck it plays.
    const main = (mind.decks.find((d) => d.id === mind.playing)?.main ?? []).map((c) => worthOf(engine, c, weights, when?.year)).sort((a, b) => a - b);
    const usual = main[main.length >> 1] ?? 0;
    const value = (c: number) => (worthOf(engine, c, weights, when?.year) - usual) * (Math.min(most(when, c), owned.get(c) ?? 0) - (mind.seen[c] ? 2 : 0.5));
    const best = [...banned].sort((a, b) => value(b) - value(a))[0];
    return best !== undefined && value(best) > 0.05 ? best : null;
}

/** Whether a set's packs did so little for it that they're worth opening again: none of the new cards made a deck. */
export const disappointing = (mind: Mind, opened: readonly number[]): boolean => {
    const fresh = new Set(opened);
    const best = mind.decks.find((d) => d.id === mind.playing);
    return !!best && best.main.filter((c) => fresh.has(c)).length < 2;
};
