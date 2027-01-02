import { copiesAllowed, copyLimitsAt } from '@ygo/shared';
import type { Engine } from '../engine';
import { COMPANY, LONERS } from './lore';
import { follows, plansFor, playedOf, realShare, timeOf, type Plan } from './plans';
import { EXTRA_TYPES, T, ZONE, fitsAny, isParticular, profileOf, type Clause, type Link, type Profile, helps } from './profile';

/*
 * The rival's deck builder: the best 40 cards it can find in its own collection.
 *
 * It scores a whole deck, never a card alone. A card counts for what it does *in this deck*:
 *
 * - `live`: how likely the cards it can't work without are there when it's drawn (an equip and the
 *   Warriors it goes on, a Ritual Monster and its Spell, a fusion's parts), from how many of them the
 *   deck runs. What a card is worth is multiplied by it, and the rest of the time it's a dead draw.
 * - links that work count on top: a searcher with targets, a boost with monsters to boost.
 * - the shape of the deck: how many monsters, how many that need Tributes, how many Traps.
 * - the Extra Deck, by how likely the deck can bring each monster out.
 *
 * The search starts from several ideas (the strongest cards, and each theme or combination the
 * collection has enough of), swaps cards while the score rises, and keeps the best deck found.
 *
 * Some of it is sense built in on top (SENSE): a card that can't be played is a hole in the deck, and
 * every Tribute monster past the first few clogs the hand more than the last.
 *
 * What everything is worth (weights.ts) was learned from duels between decks built this way:
 * api/scripts/deck-lab.
 */

export interface DeckWeights {
    /** What the deck's measures are worth (FEATURES), by name. */
    deck: Record<string, number>;
    /** What a card's traits are worth (TRAITS), by name. */
    traits: Record<string, number>;
    /** What a card is worth beyond its traits, by its passcode. */
    cards: Record<string, number>;
    /** What each kind of deck (plans.ts) is worth beyond its cards, for a whole one. */ kinds?: Record<string, number>;
    /** What counts for more in the game's first years (`earlyAt`): `atk` and `def` of a monster without Tributes, per 1000 over the usual body's 1200 and 1000 (which monsters, not how many); `big`, of one with; `arms`, a field or equip Spell, as far as the monsters suit it; and `monsters`, how much of the price of many monsters is let off. */
    early?: Record<'atk' | 'def' | 'big' | 'arms' | 'monsters', number>;
}

export interface BuiltDeck { main: number[]; extra: number[]; side: number[]; /** The kind of deck it is (plans.ts), if people play one like it. */ plan?: string }

// --- One card -----------------------------------------------------------------------------------------

export const TRAITS = [
    'monster', 'spell', 'trap',
    'low', 'lowAtk', 'lowAtk2', 'lowDef', 'mid', 'midAtk', 'high', 'highAtk', 'special', 'selfSummon',
    'effect', 'flip', 'tuner', 'spirit', 'gemini', 'union', 'pendulum',
    'quick', 'continuous', 'equip', 'field', 'ritualSpell',
    'removalMonster', 'removalSpell', 'removalTrap', 'wipe', 'backrow', 'draw', 'search', 'revive', 'negate', 'steal', 'discards', 'burn', 'heal', 'boost', 'protects', 'stall', 'fuses', 'answers', 'handCost', 'blank', 'played', 'drawback', 'unplayed',
] as const;

/** `now`: the year it's built in (`Pool.now`), which says how good a card still is. */
export function traitsOf(p: Profile, now?: number): Record<(typeof TRAITS)[number], number> {
    const monster = (p.type & T.MONSTER) !== 0, spell = (p.type & T.SPELL) !== 0, trap = (p.type & T.TRAP) !== 0;
    const low = monster && p.level <= 4 && !p.special, mid = monster && (p.level === 5 || p.level === 6) && !p.special, high = monster && p.level >= 7 && !p.special;
    const on = (b: boolean) => (b ? 1 : 0);
    const d = p.does;
    return {
        monster: on(monster), spell: on(spell), trap: on(trap),
        low: on(low), lowAtk: low ? p.atk / 1000 : 0, lowAtk2: low ? Math.max(0, p.atk - 1500) / 500 : 0, lowDef: low ? Math.max(0, p.def - 1500) / 500 : 0,
        mid: on(mid), midAtk: mid ? (p.atk - 2000) / 500 : 0, high: on(high), highAtk: high ? (p.atk - 2500) / 500 : 0, special: on(p.special), selfSummon: on(monster && p.selfSummon),
        effect: on(monster && (p.type & T.EFFECT) !== 0 && helps(p)), flip: on((p.type & T.FLIP) !== 0), tuner: on((p.type & T.TUNER) !== 0), spirit: on((p.type & T.SPIRIT) !== 0),
        gemini: on((p.type & T.GEMINI) !== 0), union: on((p.type & T.UNION) !== 0), pendulum: on((p.type & T.PENDULUM) !== 0),
        quick: on(spell && (p.type & T.QUICKPLAY) !== 0), continuous: on(!monster && (p.type & T.CONTINUOUS) !== 0), equip: on(spell && (p.type & T.EQUIP) !== 0),
        field: on(spell && (p.type & T.FIELD) !== 0), ritualSpell: on(spell && (p.type & T.RITUAL) !== 0),
        removalMonster: on(monster && d.removal), removalSpell: on(spell && d.removal), removalTrap: on(trap && d.removal), wipe: on(d.wipe), backrow: on(d.backrow),
        draw: Math.min(3, d.draw), search: on(d.search), revive: on(d.revive), negate: on(d.negate), steal: on(d.steal), discards: on(d.discards), burn: on(d.burn), heal: on(d.heal),
        boost: on(d.boost), protects: on(d.protects), stall: on(d.stall), fuses: on(d.fuses), answers: on(monster && d.answers), handCost: on(d.handCost),
        // A Spell or Trap that does nothing the builder can name: filler, unless duels say otherwise.
        blank: on(!monster && !p.links.some((l) => isParticular(l)) && !Object.entries(d).some(([k, x]) => x && k !== 'handCost' && k !== 'discards' && k !== 'heal')),
        played: playedOf(p.canon, now),
        drawback: p.drawback,
        // A Spell or Trap no one ever placed with: most are there to fill a pack.
        unplayed: on(!monster && !playedOf(p.canon)),
    };
}

/**
 * How much the game is still a matter of attack, 0 to 1. In the first sets there's hardly an effect to play: the bigger monster
 * wins, a wall holds, and a deck is mostly monsters for want of anything better. That passes quickly: about 0.8 in the first set,
 * half that by the fourth (at full weight there, decks lost 58% of their duels), and next to nothing two years on.
 */
export const earlyAt = (now?: number): number => (now ? Math.max(0, Math.min(1, (2005 - now) / 3)) ** 3 : 0);

const cardWorth = (p: Profile, w: DeckWeights, now?: number, phase = 0) => {
    const t = traitsOf(p, now);
    let v = w.cards[p.canon] ?? 0;
    for (const k of TRAITS) v += t[k] * (w.traits[k] ?? 0);
    const early = w.early ? phase : 0;
    if (early && p.type & T.MONSTER && !p.special) v += early * (p.level <= 4 ? (w.early!.atk * (p.atk - 1200) + w.early!.def * Math.max(0, p.def - 1000)) / 1000 : (w.early!.big * (p.atk - 1800)) / 1000);
    // (200 more attack is a whole class of monster then. How well it suits the deck multiplies it: `live`.)
    if (early && p.type & T.SPELL && p.type & (T.FIELD | T.EQUIP) && p.links.some((l) => (l.role === 'boost' || l.role === 'equip') && isParticular(l))) v += early * w.early!.arms;
    return v;
};

// --- The deck's measures ------------------------------------------------------------------------------

/** How many of the cards a duel shows its player by its middle turns: what "drawn in time" means. */
const SEEN = 12;
const MAIN = 40;
const buckets = (name: string, tops: number[]) => [...tops.map((t) => `${name}<=${t}`), `${name}>${tops.at(-1)}`];
const MONSTERS = [11, 14, 16, 18, 20, 22, 25], TRIBUTE1 = [0, 1, 2, 3, 4], TRIBUTE2 = [0, 1, 2, 3], TRAPS = [2, 5, 8, 11], STUCK = [0, 1, 2, 4];
export const FEATURES = [
    'dead', 'search', 'summon', 'mill', 'cost', 'use', 'boost', 'equip', 'material', 'ritual', 'bestFusion', 'bestSynchro', 'bestXyz', 'extraDepth', 'sameType', 'copies2', 'copies3', 'tributeOver', 'monstersOver', 'trapsOver', 'specialOver', 'ownStall', 'plan', 'planReal', 'company', 'alone', 'lonersOver',
    ...buckets('monsters', MONSTERS), ...buckets('tribute1', TRIBUTE1), ...buckets('tribute2', TRIBUTE2), ...buckets('traps', TRAPS), ...buckets('special', STUCK), 'useless',
] as const;
const AT = Object.fromEntries(FEATURES.map((f, i) => [f, i])) as Record<string, number>;
const bucketAt = (name: string, tops: number[], n: number) => {
    const i = tops.findIndex((t) => n <= t);
    return AT[i < 0 ? `${name}>${tops.at(-1)}` : `${name}<=${tops[i]}`]!;
};

/** The chance of having drawn at least `want` of `k` copies among the cards seen, from a 40-card deck. */
const CHANCE: number[][] = (() => {
    const choose = (n: number, k: number) => { let r = 1; for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1); return k > n || k < 0 ? 0 : r; };
    const exactly = (k: number, x: number) => (choose(k, x) * choose(MAIN - k, SEEN - x)) / choose(MAIN, SEEN);
    return [1, 2, 3].map((want) => Array.from({ length: MAIN + 1 }, (_, k) => {
        let miss = 0;
        for (let x = 0; x < want; x++) miss += exactly(k, x);
        return Math.max(0, 1 - miss);
    }));
})();
const drawn = (k: number, want = 1) => CHANCE[Math.min(3, Math.max(1, want)) - 1]![Math.min(MAIN, k)]!;
/** The chance some of `k` copies are still in the deck to be searched out. */
const inDeck = (k: number) => 1 - Math.pow(SEEN / MAIN, k);

interface Wired { link: Link; role: number; particular: boolean; fit: Uint8Array }
interface Way { kind: 'fusion' | 'synchro' | 'xyz'; worth: number; parts: Uint8Array[]; /** Synchro: Tuner i with non-Tuner j. */ level?: number; count?: number; spell: boolean }

/** A collection ready to be built from: who works with whom, worked out once. */
export interface Pool {
    engine: Engine;
    cards: Profile[];
    /** How many of each the deck may run (owned, at most 3). */
    max: number[];
    wired: Wired[][];
    /** For each monster: the cards it has any business with, worked out when first asked. */
    friends: (Uint8Array | undefined)[];
    /** For each card that only comes out by another: the cards that bring it out. */
    bringers: (Uint8Array | null)[];
    extras: { p: Profile; way: Way | null }[];
    /** Cards that do nothing but call on an Extra Deck this collection doesn't have. */
    idle: boolean[];
    fusers: Uint8Array;
    /** The kinds of decks people play that this collection comes closest to (plans.ts). */
    plans: Plan[];
    /** For each card that isn't at home everywhere: the company it keeps in real decks (lore.ts), and how much it needs it, 0 to 1. */
    company: (Company | null)[];
    /** Small groups of cards that go together and that this collection has, the most complete first. */
    packages: { i: number; want: number }[][];
    /** The year it's built in. */
    now: number;
    /** How early in the game's life it is (`earlyAt`). */
    early: number;
}

/** `with`: who it's seen with (`want` copies), how much each counts; `always`: what the Extra Deck gives of it; `all`: what full company would be. */
interface Company { with: { i: number; want: number; more: number }[]; always: number; all: number; need: number }

/** How much of its usual company a card has in a deck, 0 to 1. */
const companyOf = (c: Company, n: ArrayLike<number>) => { let s = c.always; for (const x of c.with) if (n[x.i]) s += x.more * Math.min(1, n[x.i]! / x.want); return s / c.all; };

/** Who goes with whom here, and the small packages that come of it: a card with those it's nearly always seen with. */
function companies(cards: readonly Profile[], max: readonly number[], extras: readonly { p: Profile; way: Way | null }[], now: number): Pick<Pool, 'company' | 'packages'> {
    const at = new Map(cards.map((p, i) => [p.canon, i])), out = new Set(extras.filter((e) => e.way).map((e) => e.p.canon));
    const company = cards.map((p): Company | null => {
        const list = COMPANY.get(p.canon);
        if (!list) return null;
        const all = list.reduce((s, x) => s + x.more, 0);
        return {
            with: list.filter((x) => at.has(x.card)).map((x) => ({ i: at.get(x.card)!, want: x.copies, more: x.more })),
            always: list.reduce((s, x) => s + (out.has(x.card) ? x.more : 0), 0), all, need: Math.min(1, all / 2),
        };
    });
    const found = company.flatMap((c, i) => {
        if (!c || !c.with.length) return [];
        const whole = companyOf(c, max), list = [{ i, want: max[i]! }, ...[...c.with].sort((a, b) => b.more - a.more).slice(0, 7).map((x) => ({ i: x.i, want: Math.min(max[x.i]!, Math.max(1, Math.round(x.want))) }))];
        return whole >= 0.4 ? [{ list, promise: c.need * whole * whole * (0.3 + playedOf(cards[i]!.canon, now)) }] : [];
    }).sort((a, b) => b.promise - a.promise);
    // Two packages of mostly the same cards are one.
    const packages: Pool['packages'] = [];
    for (const f of found) {
        const mine = new Set(f.list.map((x) => x.i));
        if (packages.length < 12 && !packages.some((o) => o.filter((x) => mine.has(x.i)).length > 0.5 * Math.min(o.length, mine.size))) packages.push(f.list);
    }
    return { company, packages };
}

/** When a deck is built: the year, and the banlist's copies per card. Without it the cards say the year, and three of each may be played. */
export interface When { year: number; /** How early in the game's life (`earlyAt`), by the day: the first year changes fast. */ early?: number; limits?: ReadonlyMap<number, number> }
export const whenOf = (date: string): When => ({ year: Number(date.slice(0, 4)), early: earlyAt(Number(date.slice(0, 4)) + (Number(date.slice(5, 7)) - 1) / 12), limits: copyLimitsAt(date) });

/** Prepares `owned` (passcode → copies) for building, without the cards in `banned`. */
export function poolOf(engine: Engine, owned: ReadonlyMap<number, number>, banned: ReadonlySet<number> = new Set(), when?: When): Pool {
    const byName = new Map<string, { p: Profile; n: number }>();
    for (const [code, n] of owned) {
        if (banned.has(code) || n <= 0) continue;
        const p = profileOf(engine, code);
        if (!p) continue;
        // Two artworks of one card are one card: 3 copies between them, all under the first passcode's id.
        const have = byName.get(engine.name(code));
        if (have) { if (have.p.code === code) have.n += n; } else byName.set(engine.name(code), { p, n });
    }
    const all = [...byName.values()];
    if (when?.limits) for (const x of all) x.n = Math.min(x.n, copiesAllowed(when.limits, x.p.code));
    const now = when?.year ?? timeOf(all.map((x) => x.p));
    return wire(engine, all.filter((x) => !(x.p.type & EXTRA_TYPES)), all.filter((x) => x.p.type & EXTRA_TYPES).map((x) => x.p), now, when?.early ?? earlyAt(now));
}

function wire(engine: Engine, mains: { p: Profile; n: number }[], extras: Profile[], now: number, early: number): Pool {
    const cards = mains.map((x) => x.p);
    // Many cards look for the same thing: each filter is worked out once.
    const fitted = new Map<string, Uint8Array>();
    const fit = (any: readonly Clause[]) => {
        const key = JSON.stringify(any);
        let f = fitted.get(key);
        if (!f) fitted.set(key, (f = Uint8Array.from(cards, (p) => (fitsAny(any, p) ? 1 : 0))));
        return f;
    };
    const wired = cards.map((p) => p.links.map((link): Wired => ({ link, role: AT[link.role]!, particular: isParticular(link), fit: fit(link.any) })));
    // Brought out by name or by what it is ("Harpie Lady Sisters" by Elegant Egotist), or by its Ritual Spell.
    const bringing = wired.flatMap((ws, j) => ws.filter((w) => w.link.role === 'ritual' || (w.link.role === 'summon' && w.particular)).map((w) => ({ j, fit: w.fit })));
    const bringers = cards.map((p, i) => {
        if (!p.special || p.selfSummon) return null;
        const by = new Uint8Array(cards.length);
        for (const b of bringing) if (b.j !== i && b.fit[i]) by[b.j] = 1;
        return by;
    });
    const ways = extras.map((p) => ({ p, way: wayTo(engine, p, cards, fit) })), max = mains.map((x) => Math.min(3, x.n));
    return {
        engine, cards, max, wired, bringers, friends: [], ...companies(cards, max, ways, now), fusers: Uint8Array.from(cards, (p) => (p.does.fuses ? 1 : 0)),
        extras: ways,
        idle: cards.map((p) => !!p.calls?.all && !extras.some((e) => fitsAny(p.calls!.any, e))),
        plans: plansFor(cards, max, now),
        now,
        early,
    };
}

/** How good an Extra Deck monster is once it's out. */
const extraWorth = (p: Profile) => Math.max(0.2, (p.atk - 1600) / 1000) + (p.does.removal ? 0.5 : 0) + (p.does.negate ? 0.4 : 0) + (p.does.wipe ? 0.3 : 0);

function wayTo(engine: Engine, p: Profile, cards: Profile[], find: (any: readonly Clause[]) => Uint8Array): Way | null {
    const r = p.recipe;
    if (!r || r.kind === 'other') return null;
    const fit = (any: readonly Clause[], also: (q: Profile) => boolean = () => true) => {
        const found = find(any);
        return Uint8Array.from(cards, (q, i) => (found[i] && q.type & T.MONSTER && also(q) ? 1 : 0));
    };
    const contact = /AddContactProc/.test(engine.readScript(`c${p.code}.lua`) ?? '');
    if (r.kind === 'fusion') {
        const parts = r.parts.map((x) => fit(x));
        return parts.length && parts.every((x) => x.includes(1)) ? { kind: 'fusion', worth: extraWorth(p), parts, spell: !contact } : null;
    }
    if (r.kind === 'synchro') {
        const parts = [fit(r.tuner, (q) => (q.type & T.TUNER) !== 0), fit(r.others, (q) => !(q.type & T.TUNER))];
        return parts.every((x) => x.includes(1)) ? { kind: 'synchro', worth: extraWorth(p), parts, level: p.level, spell: false } : null;
    }
    const of = fit(r.of, (q) => q.level === r.rank);
    return of.includes(1) ? { kind: 'xyz', worth: extraWorth(p), parts: [of], count: r.count, spell: false } : null;
}

const total = (fit: Uint8Array, deck: readonly number[], n: ArrayLike<number>, but = -1) => {
    let k = 0;
    for (const i of deck) if (fit[i]) k += n[i]! - (i === but ? 1 : 0);
    return k;
};

/** How likely each Extra Deck monster comes out of this deck, 0 to 1. */
function reach(pool: Pool, way: Way, deck: readonly number[], n: ArrayLike<number>): number {
    let chance = 1;
    if (way.kind === 'fusion') {
        if (way.spell) chance = drawn(total(pool.fusers, deck, n));
        // Each part, and the same card twice needs two of it.
        const seen = new Map<string, number>();
        for (const part of way.parts) {
            const key = String(part);
            const want = (seen.get(key) ?? 0) + 1;
            seen.set(key, want);
            if (!chance) return 0;
            chance *= want === 1 ? drawn(total(part, deck, n)) : drawn(total(part, deck, n), want) / Math.max(1e-6, drawn(total(part, deck, n), want - 1));
        }
        return chance;
    }
    if (way.kind === 'xyz') return drawn(total(way.parts[0]!, deck, n), way.count ?? 2);
    // Synchro: each Tuner with the monsters that make the Level with it, one or two of them.
    let best = 0, tuners = 0;
    for (const i of deck) {
        if (!way.parts[0]![i]) continue;
        tuners += n[i]!;
        const need = way.level! - pool.cards[i]!.level;
        let pairs = 0, lows = 0;
        for (const j of deck) if (way.parts[1]![j] && pool.cards[j]!.level <= 4) {
            if (pool.cards[j]!.level === need) pairs += n[j]!;
            else if (pool.cards[j]!.level < need) lows += n[j]!;
        }
        best = Math.max(best, drawn(pairs) + (1 - drawn(pairs)) * 0.35 * drawn(lows, 2));
    }
    return drawn(tuners) * best;
}

/** The cards `i` has business with, one looking for the other: by name or kind (4), or by no more than its Attribute (1). */
function friendsOf(pool: Pool, i: number): Uint8Array {
    let f = pool.friends[i];
    if (f) return f;
    f = new Uint8Array(pool.cards.length);
    const close = (w: Wired) => (w.link.any.every((c) => c.codes || c.sets || c.race) ? 4 : 1);
    for (let j = 0; j < f.length; j++) if (j !== i) for (const w of pool.wired[j]!) if (w.particular && w.fit[i]) f[j] = Math.max(f[j]!, close(w));
    for (const w of pool.wired[i]!) if (w.particular) for (let j = 0; j < f.length; j++) if (j !== i && w.fit[j]) f[j] = Math.max(f[j]!, close(w));
    return (pool.friends[i] = f);
}

/** So many cards that work with a monster make it part of the deck; one that happens to fit it doesn't. */
const SUPPORT = 6;

/**
 * How many of a deck's monsters only stand there: nothing they do helps, little in the deck works with them, and its plan
 * doesn't ask for them. One that does something, but that nobody had a use for that year, counts half.
 */
export function lonersIn(pool: Pool, deck: readonly number[], n: ArrayLike<number>, plan?: Plan): number {
    let k = 0;
    for (const i of deck) {
        const p = pool.cards[i]!;
        if (!(p.type & T.MONSTER) || plan?.cards.some((c) => c.i === i)) continue;
        const idle = !helps(p) ? 1 : pool.now && playedOf(p.canon, pool.now) < 0.03 ? 0.5 : 0;
        if (!idle) continue;
        const f = friendsOf(pool, i);
        let by = 0;
        for (const j of deck) by += (f[j]! / 4) * n[j]!;
        k += idle * n[i]! * (1 - Math.min(1, by / SUPPORT));
    }
    return k;
}

/** How many such monsters people got away with in a year. */
const usualLoners = (now: number): number => (now ? LONERS[Math.max(0, Math.min(LONERS.length - 1, Math.floor(now) - 2002))]! : LONERS[0]!);

/** How far a deck that has so much of a plan counts as that kind of deck: a fifth of one is none yet, three fifths is all there is to ask. */
export const isKind = (has: number): number => Math.max(0, Math.min(1, (has - 0.2) / 0.4));

const isField = (p: Profile) => (p.type & T.FIELD) !== 0 && (p.type & T.SPELL) !== 0;
/** How far a deck's monsters are those a field Spell strengthens: for three in ten of them it's no use (it may well help the other side more), for two in three all it can be. */
function fieldFit(pool: Pool, i: number, deck: readonly number[], n: ArrayLike<number>, bodies: number): number {
    const boosts = pool.wired[i]!.filter((w) => w.link.role === 'boost');
    if (!boosts.length) return 1;
    return Math.max(0, Math.min(1, (Math.max(...boosts.map((w) => total(w.fit, deck, n, i))) / Math.max(1, bodies) - 0.3) / 0.35));
}

/** Measures a deck (`n`: copies of each card of the pool): what fills `out` is FEATURES, and the result says how live each card is. `only`: the one plan it's held to. */
export function measure(pool: Pool, deck: readonly number[], n: ArrayLike<number>, out: Float64Array, live: Float64Array, only?: Plan): { plan: Plan; has: number } | null {
    out.fill(0);
    let monsters = 0, tribute1 = 0, tribute2 = 0, traps = 0, stuck = 0;
    const types = new Map<number, number>();
    let bodies = 0;
    let fields = 0;
    for (const i of deck) if (pool.cards[i]!.type & T.MONSTER) bodies += n[i]!; else if (isField(pool.cards[i]!)) fields += n[i]!;
    for (const i of deck) {
        const p = pool.cards[i]!, copies = n[i]!, at = isField(p) ? fieldFit(pool, i, deck, n, bodies) : 1;
        let l = 1;
        for (const w of pool.wired[i]!) {
            const { zones, count, need } = w.link;
            if (!w.particular && !need) continue;
            // (A monster that only fetches more of itself fetches nothing.)
            const k = total(w.fit, deck, n, i) - (zones & ZONE.DECK && w.fit[i] ? copies - 1 : 0);
            // An equip or a boost needs its monster on the field, not just drawn: how many of the deck's monsters it suits.
            const suits = w.link.role === 'equip' || w.link.role === 'boost' ? Math.min(1, (1.25 * k) / Math.max(1, bodies)) : 1;
            const chance = (zones & ZONE.DECK ? inDeck(k) : drawn(k, count)) * suits;
            if (need) l *= chance;
            if (w.particular) out[w.role]! += chance * copies * at;
        }
        if (p.does.fuses && p.type & T.SPELL) {
            let best = 0;
            for (const e of pool.extras) if (e.way?.kind === 'fusion' && e.way.spell) best = Math.max(best, reach(pool, e.way, deck, n));
            // Having the fusion Spell in hand is given here: what matters is the parts.
            l *= Math.min(1, best / Math.max(0.05, drawn(total(pool.fusers, deck, n))));
        }
        // Some destroy themselves next to any other kind of monster.
        if (p.only) { let others = 0; for (const j of deck) if (pool.cards[j]!.type & T.MONSTER && !fitsAny(p.only, pool.cards[j]!)) others += n[j]!; l *= Math.max(0, 1 - (1.5 * others) / Math.max(1, bodies)); }
        const by = pool.bringers[i];
        if (by) l *= drawn(total(by, deck, n));
        // A field Spell is for a deck of the monsters it suits, and one at a time: another, of whatever kind, takes its place.
        if (isField(p)) l *= at * Math.max(0, 1 - 0.2 * (copies - 1) - 0.3 * (fields - copies));
        if (pool.idle[i]) l = 0;
        live[i] = l;
        // With its company it does what people ran it for; on its own it's a stray.
        const c = pool.company[i];
        if (c) { const has = companyOf(c, n); out[AT.company!]! += copies * c.need * has * has; out[AT.alone!]! += copies * c.need * (1 - has); }
        out[AT.dead!]! += (1 - l) * copies;
        // Waiting for a partner now and then is a price; hardly ever finding one is a card the deck can't use.
        out[AT.useless!]! += Math.max(0, 1 - 4 * l) * copies;
        if (copies === 2) out[AT.copies2!]!++;
        if (copies >= 3) out[AT.copies3!]!++;
        if (p.type & T.MONSTER) {
            monsters += copies;
            types.set(p.race, (types.get(p.race) ?? 0) + copies);
            if (p.special) stuck += copies;
            else if (p.level >= 7) tribute2 += copies;
            else if (p.level >= 5) tribute1 += copies;
        } else if (p.type & T.TRAP) traps += copies;
    }
    const plan = planIn(pool, n, only), like = plan ? Math.min(1, plan.has / 0.6) : 0;
    if (plan) { out[AT.plan!] = plan.has * plan.has * plan.plan.good; out[AT.planReal!] = realShare(plan.plan, n) ** 2 * plan.plan.good; }
    for (const [name, tops, count] of [['monsters', MONSTERS, monsters], ['tribute1', TRIBUTE1, tribute1], ['tribute2', TRIBUTE2, tribute2], ['traps', TRAPS, traps], ['special', STUCK, stuck]] as const) out[bucketAt(name, tops as number[], count)] = 1;
    // A deck that's meant to have few monsters, or many, is none the worse for it.
    if (plan && plan.plan.monsters < 17) for (const top of MONSTERS.slice(0, 3)) if (top >= plan.plan.monsters - 2) out[AT[`monsters<=${top}`]!]! *= 1 - like;
    // Past a healthy number, each one more is worse: the buckets above stop counting.
    out[AT.tributeOver!] = Math.max(0, tribute1 + 2 * tribute2 - 3);
    out[AT.monstersOver!] = monsters <= 22 ? 0 : monsters <= 29 ? (monsters - 22) ** 2 / 12 : 4.1 + 1.8 * (monsters - 29);
    out[AT.trapsOver!] = Math.max(0, traps - 9);
    if (plan && monsters <= plan.plan.monsters + 1) out[AT.monstersOver!]! *= 1 - like;
    if (plan && traps <= plan.plan.traps + 1) out[AT.trapsOver!]! *= 1 - like;
    // (Against what was usual: one too many was nothing in 2002, and a hole in the deck in 2012.)
    const usual = usualLoners(pool.now);
    out[AT.lonersOver!] = Math.max(0, lonersIn(pool, deck, n, plan && plan.has >= 0.35 ? plan.plan : undefined) - usual) / (usual + 1);
    out[AT.specialOver!] = Math.max(0, stuck - 3);
    // Gravity Bind over one's own attackers.
    for (const i of deck) {
        const stops = pool.cards[i]!.does.stopsAll;
        if (!stops || !monsters) continue;
        let held = 0;
        for (const j of deck) if (pool.cards[j]!.type & T.MONSTER && pool.cards[j]!.level >= stops && pool.cards[j]!.atk >= 1000) held += n[j]!;
        out[AT.ownStall!]! += (n[i]! * held) / monsters;
    }
    if (monsters) out[AT.sameType!] = Math.max(0, ...types.values()) / monsters;
    let depth = 0;
    for (const e of pool.extras) {
        if (!e.way) continue;
        const r = reach(pool, e.way, deck, n) * e.way.worth;
        const at = e.way.kind === 'fusion' ? AT.bestFusion! : e.way.kind === 'synchro' ? AT.bestSynchro! : AT.bestXyz!;
        out[at] = Math.max(out[at]!, r);
        depth += r;
    }
    out[AT.extraDepth!] = Math.log1p(depth);
    return plan;
}

// --- The search ----------------------------------------------------------------------------------------

export interface BuildOptions {
    weights: DeckWeights;
    rng: () => number;
    /** How much each card's worth is thrown off (for the lab's varied decks; 0 to build the best). */
    noise?: number;
    /** And how much each measure of the deck (also for the lab). */
    shapeNoise?: number;
    /** How many ideas to start from. */
    starts?: number;
    /** Decks it has already (Main Decks): the search starts by improving these. */
    decks?: number[][];
    /** The most cards looked at, the most promising first. */
    shortlist?: number;
}

/** Builds the best deck it finds in `owned`; null when there aren't 40 cards to play. */
export function buildDeck(engine: Engine, owned: ReadonlyMap<number, number>, banned: ReadonlySet<number>, options: BuildOptions): (BuiltDeck & { score: number }) | null {
    return buildFrom(poolOf(engine, owned, banned), options);
}

export function buildFrom(whole: Pool, options: BuildOptions): (BuiltDeck & { score: number }) | null {
    const search = searchIn(whole, options);
    if (!search) return null;
    let best: Found | null = null;
    for (const start of search.starts.slice(0, options.starts ?? 5)) {
        const found = search.from(start);
        if (!best || found.score > best.score) best = found;
    }
    return best && search.deck(best);
}

/** How far a deck held to one plan goes for it, beyond what that's worth in duels. */
const PLAN_PULL = 1.8;

interface Found { n: Uint8Array; score: number; start: Start }
/** What a search sets out from: cards to build around, or a deck to improve. */
interface Start { idea: number[]; deck?: number; /** Cards to start the deck from, a copy each time they're named. */ cards?: number[]; /** The one plan it's built for: otherwise every start drifts to the same deck. */ plan?: Plan }

/** A collection cut down and weighed, ready to search from any start. */
function searchIn(whole: Pool, options: BuildOptions) {
    if (whole.max.reduce((a, b) => a + b, 0) < MAIN) return null;
    const { weights, rng } = options, { now, early } = whole;
    const gauss = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
    const jitter = whole.cards.map(() => (options.noise ? gauss() * options.noise : 0));
    const kept = new Set((options.decks ?? []).flat());
    const pool = shortlisted(whole, whole.cards.map((p, i) => cardWorth(p, weights, now, early) + jitter[i]!), options.shortlist ?? 130, kept);
    const at = new Map(whole.cards.map((p, i) => [p, i]));
    const worth = pool.cards.map((p) => cardWorth(p, weights, now, early) + jitter[at.get(p)!]!);
    const w = Float64Array.from(FEATURES, (f) => (weights.deck[f] ?? 0) + (options.shapeNoise ? gauss() * options.shapeNoise : 0));
    const out = new Float64Array(FEATURES.length), live = new Float64Array(pool.cards.length), letOff = (weights.early?.monsters ?? 0) * early;
    const scoreFor = (only?: Plan) => (n: Uint8Array) => {
        const deck: number[] = [];
        for (let i = 0; i < n.length; i++) if (n[i]) deck.push(i);
        const kind = measure(pool, deck, n, out, live, only);
        // What duels say of that kind of deck, as far as it is one.
        let s = kind ? (weights.kinds?.[kind.plan.name] ?? 0) * isKind(kind.has) : 0;
        for (let f = 0; f < w.length; f++) s += out[f]! * w[f]!;
        // (Many monsters are no fault while there's little else worth playing.)
        s -= out[AT.monstersOver!]! * w[AT.monstersOver!]! * letOff;
        // (Held to one plan, it goes further for it: or every deck ends up the same pile of staples.)
        if (only) s += out[AT.plan!]! * PLAN_PULL;
        for (const i of deck) s += live[i]! * n[i]! * worth[i]!;
        return s;
    };
    const scoreOf = scoreFor();
    const byCode = new Map(pool.cards.map((p, i) => [p.code, i]));
    const starts: Start[] = [...(options.decks ?? []).map((_, deck) => ({ idea: [], deck })), { idea: [] }, ...mixed(planned(pool).slice(0, 7), packaged(pool).slice(0, 4)), ...ideas(pool, worth).slice(1).map((idea) => ({ idea }))];
    return {
        pool, worth, scoreOf, starts,
        from(start: Start): Found {
            const given = start.deck === undefined ? null : options.decks![start.deck]!;
            const n = fill(pool, worth, start.idea, given?.map((c) => byCode.get(c)).filter((i): i is number => i !== undefined) ?? start.cards);
            const score = climb(pool, n, start.plan ? scoreFor(start.plan) : scoreOf, rng);
            return { n, score: start.plan ? scoreOf(n) : score, start };
        },
        /** How much better `n` gets by one more card (`i`), for the card it misses least. */
        gain(n: Uint8Array, i: number): number {
            const before = scoreOf(n);
            let best = -Infinity;
            n[i]!++;
            for (let o = 0; o < n.length; o++) if (n[o] && o !== i) { n[o]!--; best = Math.max(best, scoreOf(n)); n[o]!++; }
            n[i]!--;
            return best - before;
        },
        counts: (main: readonly number[]) => {
            const n = new Uint8Array(pool.cards.length);
            for (const c of main) { const i = byCode.get(c); if (i !== undefined) n[i]!++; }
            return n;
        },
        indexOf: (code: number) => byCode.get(code),
        deck: (f: Found) => {
            const plan = planIn(pool, f.n, f.start.plan);
            return { ...finish(whole, pool, f.n, worth), score: f.score, ...(plan && plan.has >= 0.35 ? { plan: plan.plan.name } : {}) };
        },
    };
}

/** The kind of deck it's most like, and how much. */
function planIn(pool: Pool, n: ArrayLike<number>, only?: Plan): { plan: Plan; has: number } | null {
    let best: { plan: Plan; has: number } | null = null;
    for (const plan of only ? [only] : pool.plans) {
        if (best && plan.whole ** 2 * plan.good <= best.has ** 2 * best.plan.good) continue;
        const has = follows(plan, n);
        if (!best || has ** 2 * plan.good > best.has ** 2 * best.plan.good) best = { plan, has };
    }
    return best;
}

/** A start from each package: its cards, and what suits them best. */
const packaged = (pool: Pool): Start[] => pool.packages.map((p) => ({ idea: [], cards: p.flatMap((x) => Array<number>(x.want).fill(x.i)) }));
/** One of each in turn. */
const mixed = <X>(a: readonly X[], b: readonly X[]): X[] => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]).flat().filter((x): x is X => x !== undefined);

/** A start from each plan: its cards, as many as people run. */
const planned = (pool: Pool): Start[] => pool.plans.map((plan) => ({ idea: [], plan, cards: [...plan.cards].sort((a, b) => b.worth * b.want - a.worth * a.want).flatMap((c) => Array<number>(Math.round(c.want)).fill(c.i)) }));

/** The best of a list, then the best of each other plan, then the rest: a player with three decks has three different ones. */
export function varied<D extends { plan?: string }>(best: readonly D[], keep: number): D[] {
    const plans = new Set<string | undefined>();
    const fresh = best.filter((d) => !plans.has(d.plan) && plans.add(d.plan));
    return [...fresh, ...best.filter((d) => !fresh.includes(d))].slice(0, keep);
}

/** How many cards two decks share. */
export function shared(a: readonly number[], b: readonly number[]): number {
    const left = new Map<number, number>();
    for (const c of a) left.set(c, (left.get(c) ?? 0) + 1);
    let n = 0;
    for (const c of b) { const k = left.get(c) ?? 0; if (k) { n++; left.set(c, k - 1); } }
    return n;
}

/** Two decks sharing more cards than this are the same deck, tuned. */
const SAME_DECK = 27;
/** Decks of two kinds may share their staples. */
const SAME_STAPLES = 33;

/**
 * Several different decks from one collection, best first: the ones in `options.decks` improved with what's new
 * (`was` says which), and the best new ideas. `breathe` is waited on between searches, so a server can do other work.
 */
export async function buildMany(whole: Pool, options: BuildOptions & { keep: number }, breathe: () => Promise<void> = async () => undefined): Promise<(BuiltDeck & { score: number; was?: number })[]> {
    const search = searchIn(whole, options);
    if (!search) return [];
    const found: (BuiltDeck & { score: number; was?: number })[] = [];
    for (const start of search.starts.slice(0, (options.decks?.length ?? 0) + (options.starts ?? 6))) {
        await breathe();
        const f = search.from(start), deck = { ...search.deck(f), ...(start.deck === undefined ? {} : { was: start.deck }) };
        const twin = found.findIndex((d) => shared(d.main, deck.main) > (d.plan === deck.plan ? SAME_DECK : SAME_STAPLES));
        // (A deck it has been playing stays that deck, in its better form.)
        if (twin < 0) found.push(deck);
        else if (deck.score > found[twin]!.score) found[twin] = { ...deck, ...(found[twin]!.was === undefined ? {} : { was: found[twin]!.was }) };
    }
    return varied(found.sort((a, b) => b.score - a.score), options.keep);
}

/**
 * How much one more copy of each of `candidates` would better a deck of this collection (`whole` already counts the extra
 * copies as owned), most first. The likeliest few get a real search each: a missing piece can make a deck of its own.
 */
export async function bestAdditions(whole: Pool, decks: readonly (readonly number[])[], candidates: readonly number[], options: BuildOptions, breathe: () => Promise<void> = async () => undefined): Promise<{ code: number; gain: number }[]> {
    const search = searchIn(whole, { ...options, decks: [...decks.map((d) => [...d]), [...candidates]].filter((d) => d.length) });
    if (!search) return candidates.map((code) => ({ code, gain: cardWorth(profileOf(whole.engine, code)!, options.weights, whole.now, whole.early) })).sort((a, b) => b.gain - a.gain);
    const now = decks.map((d) => search.counts(d));
    const list: { code: number; gain: number; i: number }[] = [];
    for (const code of candidates) {
        const i = search.indexOf(code);
        if (i === undefined) continue;
        if (list.length % 8 === 0) await breathe();
        list.push({ code, i, gain: Math.max(...now.map((n) => search.gain(n, i)), search.worth[i]! * 0.25 - 0.5) });
    }
    list.sort((a, b) => b.gain - a.gain);
    // The card with its partners: a deck started from both, against the best deck there is now.
    const best = Math.max(...now.map((n) => search.scoreOf(n)));
    const others = new Set(list.map((x) => x.i));
    for (const x of list.slice(0, 5)) {
        await breathe();
        const { pool } = search, held = pool.max.map((m, i) => (i !== x.i && others.has(i) ? Math.max(0, m - 1) : m));
        const real = [...pool.max];
        pool.max.splice(0, held.length, ...held);
        const partners = pool.wired[x.i]!.filter((w) => w.particular).flatMap((w) => [...w.fit.keys()].filter((j) => w.fit[j] && held[j]! > 0)).sort((a, b) => search.worth[b]! - search.worth[a]!).slice(0, 8);
        const f = search.from({ idea: [x.i, ...partners] });
        pool.max.splice(0, real.length, ...real);
        if (f.n[x.i]) x.gain = Math.max(x.gain, f.score - best);
    }
    return list.sort((a, b) => b.gain - a.gain).map(({ code, gain }) => ({ code, gain }));
}

/** The pool cut to the cards worth weighing: the best on their own, and every card that works with them. */
function shortlisted(pool: Pool, worth: number[], size: number, kept: ReadonlySet<number>): Pool {
    if (pool.cards.length <= size) return { ...pool, max: [...pool.max] };
    // A card's promise: its own worth, and the best of what it works with.
    const promise = [...worth];
    pool.wired.forEach((ws, i) => {
        for (const w of ws) {
            if (!w.particular) continue;
            let partner = -Infinity, count = 0;
            for (let j = 0; j < worth.length; j++) if (w.fit[j] && j !== i) { partner = Math.max(partner, worth[j]!); count += pool.max[j]!; }
            if (count < w.link.count) { if (w.link.need) promise[i]! -= 2; continue; }
            promise[i]! += 0.03;
            for (let j = 0; j < worth.length; j++) if (w.fit[j] && j !== i && worth[i]! > 0) promise[j]! += 0.004;
        }
    });
    for (const e of pool.extras) {
        if (!e.way) continue;
        for (const part of e.way.parts) for (let j = 0; j < part.length; j++) if (part[j]) promise[j]! += e.way.kind === 'fusion' ? 0.05 * e.way.worth : 0.002;
    }
    const keep = new Set([...promise.keys()].sort((a, b) => promise[b]! - promise[a]!).slice(0, size));
    for (const plan of pool.plans) for (const c of plan.cards) keep.add(c.i);
    for (const p of pool.packages) for (const x of p) keep.add(x.i);
    // Enough plain bodies to fill a deck, whatever the rest looks like.
    for (const i of [...worth.keys()].filter((j) => pool.cards[j]!.type & T.MONSTER && pool.cards[j]!.level <= 4 && !pool.cards[j]!.special).sort((a, b) => worth[b]! - worth[a]!).slice(0, 25)) keep.add(i);
    // And the best Spells and Traps.
    for (const i of [...worth.keys()].filter((j) => !(pool.cards[j]!.type & T.MONSTER) && promise[j]! > -1).sort((a, b) => worth[b]! - worth[a]!).slice(0, 35)) keep.add(i);
    pool.cards.forEach((p, i) => { if (kept.has(p.code)) keep.add(i); });
    const at = [...keep], company = new Set(at.flatMap((i) => (COMPANY.get(pool.cards[i]!.canon) ?? []).map((x) => x.card)));
    return wire(pool.engine, at.map((i) => ({ p: pool.cards[i]!, n: pool.max[i]! })), [...pool.extras.filter((e) => e.way).sort((a, b) => b.way!.worth - a.way!.worth).filter((e, i) => i < 40 || company.has(e.p.canon)).map((e) => e.p), ...called(pool, at).filter((p) => !pool.extras.some((e) => e.p === p && e.way))], pool.now, pool.early);
}

/** The Extra Deck monsters these cards bring out by their own effect: the best five each. */
function called(pool: Pool, cards: readonly number[]): Profile[] {
    const out = new Set<Profile>();
    for (const i of cards) {
        const calls = pool.cards[i]!.calls;
        if (calls) for (const e of pool.extras.filter((x) => fitsAny(calls.any, x.p)).sort((a, b) => extraWorth(b.p) - extraWorth(a.p)).slice(0, 5)) out.add(e.p);
    }
    return [...out];
}

/** What to build around: nothing in particular first, then each combination and theme there's enough of, the most promising first. */
function ideas(pool: Pool, worth: number[]): number[][] {
    const found: { cards: number[]; promise: number }[] = [];
    const consider = (cards: number[], extra = 0) => {
        const unique = [...new Set(cards)];
        const copies = unique.reduce((a, i) => a + pool.max[i]!, 0);
        if (copies >= 2) found.push({ cards: unique, promise: extra + unique.map((i) => Math.max(-0.1, worth[i]!) * pool.max[i]!).sort((a, b) => b - a).slice(0, 14).reduce((a, b) => a + b, 0) });
    };
    pool.wired.forEach((ws, i) => {
        for (const w of ws) if (w.particular) consider([i, ...[...w.fit.keys()].filter((j) => w.fit[j] && j !== i).sort((a, b) => worth[b]! - worth[a]!).slice(0, 8)], 0.05);
    });
    for (const e of pool.extras) {
        if (!e.way || e.way.kind !== 'fusion') continue;
        const parts = e.way.parts.map((part) => [...part.keys()].filter((j) => part[j]).sort((a, b) => worth[b]! - worth[a]!)[0]!);
        consider([...parts, ...(e.way.spell ? [...pool.fusers.keys()].filter((j) => pool.fusers[j]) : [])], e.way.worth * 0.15);
    }
    const sets = new Map<number, number[]>();
    pool.cards.forEach((p, i) => { for (const s of p.sets) { const k = s & 0xfff; sets.set(k, [...(sets.get(k) ?? []), i]); } });
    for (const list of sets.values()) if (list.length > 2) consider(list, 0.1);
    found.sort((a, b) => b.promise - a.promise);
    // Two ideas with the same heart are one.
    const out: number[][] = [[]], hearts = new Set<string>();
    for (const f of found) {
        const heart = f.cards.slice(0, 2).sort((a, b) => a - b).join();
        if (hearts.has(heart)) continue;
        hearts.add(heart);
        out.push(f.cards);
    }
    return out;
}

/** A first deck: the idea's cards, then the best of the rest in a sound shape. */
function fill(pool: Pool, worth: number[], idea: number[], given: number[] = []): Uint8Array {
    const n = new Uint8Array(pool.cards.length);
    let size = 0, monsters = 0, tributes = 0;
    const put = (i: number) => {
        const p = pool.cards[i]!;
        n[i]!++;
        size++;
        if (p.type & T.MONSTER) { monsters++; if (p.level >= 5) tributes++; }
    };
    for (const i of given) if (size < MAIN && n[i]! < pool.max[i]!) put(i);
    for (const i of idea) for (let k = 0; k < pool.max[i]! && size < 22 && !(pool.cards[i]!.level >= 5 && k >= 1); k++) put(i);
    const order = [...worth.keys()].sort((a, b) => worth[b]! - worth[a]!);
    for (const strict of [true, false]) for (const i of order) {
        const p = pool.cards[i]!, monster = (p.type & T.MONSTER) !== 0;
        while (size < MAIN && n[i]! < pool.max[i]!) {
            if (strict && (monster ? monsters >= 20 || (p.level >= 5 && tributes >= 3) || p.special : size - monsters >= 20 || pool.wired[i]!.some((w) => w.link.need && w.particular))) break;
            put(i);
        }
    }
    return n;
}

/** Swaps one card at a time, and then pairs, while the deck gets better; leaves the best in `n` and returns its score. */
function climb(pool: Pool, n: Uint8Array, scoreOf: (n: Uint8Array) => number, rng: () => number): number {
    let score = scoreOf(n);
    const swap = (out: number, into: number) => {
        n[out]!--; n[into]!++;
        const next = scoreOf(n);
        if (next > score + 1e-9) { score = next; return true; }
        n[out]!++; n[into]!--;
        return false;
    };
    for (let round = 0; round < 6; round++) {
        let better = false;
        // What the deck misses least comes out first.
        const inDeckNow = [...n.keys()].filter((i) => n[i]);
        const loss = new Map(inDeckNow.map((i) => { n[i]!--; const s = scoreOf(n); n[i]!++; return [i, score - s]; }));
        const outs = inDeckNow.sort((a, b) => loss.get(a)! - loss.get(b)!).slice(0, 12);
        // And what it would gain most from comes in first.
        const ins = [...n.keys()].filter((i) => n[i]! < pool.max[i]!).map((i) => { n[i]!++; const s = scoreOf(n); n[i]!--; return { i, s }; }).sort((a, b) => b.s - a.s).slice(0, 40).map((x) => x.i);
        for (const into of ins) for (const out of outs) if (out !== into && n[out] && n[into]! < pool.max[into]! && swap(out, into)) { better = true; break; }
        // A combination is worth nothing by halves: two cards that go together come in at once.
        for (let tries = 0; tries < 60; tries++) {
            const a = Math.floor(rng() * n.length);
            const w = pool.wired[a]!.filter((x) => x.particular);
            if (!w.length || n[a]! >= pool.max[a]!) continue;
            const fit = w[Math.floor(rng() * w.length)]!.fit;
            const mates = [...fit.keys()].filter((j) => fit[j] && j !== a && n[j]! < pool.max[j]!);
            if (!mates.length) continue;
            const b = mates[Math.floor(rng() * mates.length)]!;
            const [x, y] = [outs[Math.floor(rng() * outs.length)]!, outs[Math.floor(rng() * outs.length)]!];
            if (!n[x] || !n[y] || (x === y && n[x]! < 2)) continue;
            n[a]!++; n[b]!++; n[x]!--; n[y]!--;
            const next = scoreOf(n);
            if (next > score + 1e-9) { score = next; better = true; } else { n[a]!--; n[b]!--; n[x]!++; n[y]!++; }
        }
        // Packages come and go whole: half of one in place of half of another is no better than either.
        const fewest = () => [...n.keys()].filter((i) => n[i]).map((i) => { n[i]!--; const s = scoreOf(n); n[i]!++; return { i, s }; }).sort((a, b) => b.s - a.s).map((x) => x.i);
        const was = new Uint8Array(n.length);
        for (const p of pool.packages) for (const goes of [false, true]) {
            was.set(n);
            const mine = new Set(p.map((x) => x.i));
            let room = 0;
            if (goes) { for (const x of p) if (pool.company[x.i]) { room += n[x.i]!; n[x.i] = 0; } } else for (const x of p) { const more = Math.max(0, x.want - n[x.i]!); n[x.i]! += more; room -= more; }
            if (!room) { n.set(was); continue; }
            for (const i of room < 0 ? fewest() : []) while (room < 0 && n[i] && !mine.has(i)) { n[i]!--; room++; }
            for (const i of room > 0 ? ins : []) while (room > 0 && n[i]! < pool.max[i]! && !mine.has(i)) { n[i]!++; room--; }
            const next = room === 0 ? scoreOf(n) : -Infinity;
            if (next > score + 1e-9) { score = next; better = true; } else n.set(was);
        }
        if (!better) break;
    }
    return score;
}

/** The deck as passcodes, with its Extra Deck (what it can bring out, likeliest and strongest first) and a side deck of answers. */
function finish(whole: Pool, pool: Pool, n: Uint8Array, worth: number[]): BuiltDeck {
    const main: number[] = [], deck: number[] = [];
    n.forEach((k, i) => { if (k) deck.push(i); for (let c = 0; c < k; c++) main.push(pool.cards[i]!.code); });
    const wired = wire(whole.engine, pool.cards.map((p, i) => ({ p, n: pool.max[i]! })), whole.extras.filter((e) => e.way).map((e) => e.p), whole.now, whole.early);
    const reached = wired.extras.map((e) => ({ code: e.p.code, v: e.way ? reach(wired, e.way, deck, n) * e.way.worth : 0 })).filter((e) => e.v > 0).sort((a, b) => b.v - a.v).map((e) => e.code);
    // What its cards call on comes first: without it they do nothing.
    const extra = [...new Set([...called({ ...pool, extras: whole.extras }, deck).map((p) => p.code), ...reached])].slice(0, 15);
    const side = [...worth.keys()]
        .filter((i) => n[i]! < pool.max[i]! && (pool.cards[i]!.does.backrow || pool.cards[i]!.does.removal) && !pool.wired[i]!.some((w) => w.link.need && w.particular))
        .filter((i) => worth[i]! > 0)
        .sort((a, b) => worth[b]! - worth[a]!).flatMap((i) => Array.from({ length: pool.max[i]! - n[i]! }, () => pool.cards[i]!.code)).slice(0, 15);
    return { main, extra, side };
}
