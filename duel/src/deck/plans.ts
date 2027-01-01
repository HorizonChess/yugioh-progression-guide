import { CARDS, KINDS, ROLES } from './lore';
import { T, type Profile } from './profile';

/*
 * How people build decks, learned from placed tournament decks of every format up to the game's newest set
 * (api/scripts/deck-lab/lore.ts writes lore.ts from them):
 *
 * - the kinds of decks there are, and how many of each card each runs;
 * - how widely each card was played.
 *
 * A collection rarely has all of a deck. What it lacks is stood in for by what it has that does the same job
 * (`roleOf`), which counts for half.
 */

/** What a card does in a deck, in short: two cards of the same role can stand in for each other. */
export function roleOf(p: Profile): string {
    const d = p.does, does = [d.removal && 'kill', d.wipe && 'wipe', d.backrow && 'back', d.draw > 0 && 'draw', d.search && 'find', d.revive && 'back-up', d.steal && 'take', d.discards && 'hand', d.burn && 'burn', (d.stall || d.stopsAll > 0) && 'hold', d.negate && 'stop', d.loads && 'load', d.fuses && 'fuse'].filter(Boolean).join('+');
    if (!(p.type & T.MONSTER)) return `${p.type & T.SPELL ? 'S' : 'T'}:${does}`;
    const size = p.special ? 'special' : p.level >= 7 ? 'high' : p.level >= 5 ? 'mid' : p.atk >= 1700 ? 'strong' : p.atk < 1000 ? 'small' : 'low';
    return `${size}${p.type & T.TUNER ? '!' : ''}:${does}`;
}

/** How widely a card was played, 0 to 1: the share of decks that ran it around the year `now`, or without one in the formats that liked it most. */
export function playedOf(canon: number, now?: number): number {
    const c = CARDS.get(canon);
    if (!c || !now) return c?.played ?? 0;
    return parseInt(c.times[Math.max(0, Math.min(c.times.length - 1, Math.floor(now) - 2002))]!, 36) / 35;
}

/** The time a collection is from: the year the newest dozen of its cards that people ever won with came out. */
export const timeOf = (cards: readonly Profile[]): number => cards.map((p) => CARDS.get(p.canon)?.since ?? 0).filter((y) => y < 9999).sort((a, b) => b - a)[11] ?? 0;

/** How many years a kind of deck stays in fashion, and how many kinds are choice enough. */
const RECENT = 3, ENOUGH = 4;

/** A kind of deck as this collection can build it. */
export interface Plan {
    name: string;
    /** Cards of the pool, how many of each, and how much each copy makes it that kind of deck (all of them together: 1 at most). */
    cards: { i: number; want: number; worth: number; /** It only does the job of a card that's missing. */ stand?: boolean }[];
    /** What it's all there for, where that only comes out its own way (a Chaos monster): a deck without one of these isn't it. */
    hearts: number[];
    /** What it runs in twos and threes, which is what it's about: the ones the collection has, and how many there are in all. */
    core: number[];
    cores: number;
    /** How much of it the collection has. */
    whole: number;
    /** How well that kind of deck did, 0.8 to 1.2: rare ones less, the ones everybody feared more. */
    good: number;
    monsters: number;
    traps: number;
    year: number;
}

/** The kinds this collection comes closest to, the most promising first. */
export function plansFor(cards: readonly Profile[], max: readonly number[], now: number, most = 10): Plan[] {
    const at = new Map(cards.map((p, i) => [p.canon, i]));
    const byRole = new Map<string, number[]>();
    cards.forEach((p, i) => { const r = roleOf(p); byRole.set(r, [...(byRole.get(r) ?? []), i]); });
    for (const l of byRole.values()) l.sort((a, b) => playedOf(cards[b]!.canon, now) - playedOf(cards[a]!.canon, now) || cards[b]!.atk - cards[a]!.atk);
    const all = KINDS.map((kind): Plan => {
        const sum = kind.cards.reduce((s, [c, n]) => s + n * CARDS.get(c)!.tells, 0);
        const got = new Map<number, { want: number; worth: number; stand?: boolean }>();
        const missing: { role: string; n: number; worth: number }[] = [];
        let exact = 0;
        for (const [c, n] of kind.cards) {
            const worth = CARDS.get(c)!.tells / sum, i = at.get(c), have = i === undefined ? 0 : Math.min(n, max[i]!);
            if (have) { got.set(i!, { want: have, worth }); exact += have * worth; }
            if (n - have >= 0.5) missing.push({ role: ROLES[CARDS.get(c)!.role]!, n: n - have, worth });
        }
        let whole = exact;
        for (const m of missing) for (const i of byRole.get(m.role) ?? []) {
            if (m.n < 0.5) break;
            if (got.has(i)) continue;
            const take = Math.min(m.n, max[i]!);
            got.set(i, { want: take, worth: m.worth / 2, stand: true });
            whole += (take * m.worth) / 2;
            m.n -= take;
        }
        // What only comes out its own way is what the rest is there for: Chaos without a Chaos monster is no Chaos.
        const hearts = kind.cards.filter(([c]) => ROLES[CARDS.get(c)!.role]!.startsWith('special'));
        const mine = hearts.length ? [...got.keys()].filter((i) => cards[i]!.special) : [];
        if (hearts.length && !mine.length) exact = 0;
        const core = kind.cards.filter(([, n]) => n >= 1.8).map(([c]) => c);
        // (Without a fair part of the real cards it's another deck by the same name.)
        return { name: kind.name, cards: [...got].map(([i, x]) => ({ i, ...x })), hearts: mine, core: core.filter((c) => at.has(c)).map((c) => at.get(c)!), cores: core.length, whole: exact < 0.25 ? 0 : whole, good: 0.8 + 0.4 * kind.good, year: kind.year, monsters: kind.monsters, traps: kind.traps };
    }).filter((p) => p.whole >= 0.4).sort((a, b) => b.whole * b.good - a.whole * a.good).filter(different());
    // Players build what their time plays: kinds of the last few years, and older ones only while there aren't enough of those.
    const recent = all.filter((p) => p.year > now - RECENT);
    return [...recent, ...all.filter((p) => !recent.includes(p)).slice(0, Math.max(0, ENOUGH - recent.length))].slice(0, most);
}

/** Lets through what isn't much like anything before it: many kinds are one deck by other names, or from another year. */
function different(): (p: Plan) => boolean {
    const kept: Map<number, number>[] = [];
    return (p) => {
        const mine = new Map(p.cards.map((c) => [c.i, c.want * c.worth]));
        const like = (o: Map<number, number>) => { let s = 0; for (const [i, x] of mine) s += Math.min(x, o.get(i) ?? 0); return s / p.whole; };
        if (kept.some((o) => like(o) > 0.5)) return false;
        kept.push(mine);
        return true;
    };
}

/** How much of a plan's own cards a deck has, 0 to 1, whatever stands in for the rest. */
export function realShare(plan: Plan, n: ArrayLike<number>): number {
    let s = 0;
    for (const c of plan.cards) if (!c.stand) s += Math.min(n[c.i]!, c.want) * c.worth;
    return s;
}

/** How much of a plan a deck has, 0 to 1. */
export function follows(plan: Plan, n: ArrayLike<number>): number {
    if (plan.hearts.length && !plan.hearts.some((i) => n[i])) return 0;
    let s = 0;
    for (const c of plan.cards) s += Math.min(n[c.i]!, c.want) * c.worth;
    // With less than half of what it's about, it's that kind of deck by name only.
    if (!plan.cores) return s;
    let core = 0;
    for (const i of plan.core) if (n[i]) core++;
    return s * Math.min(1, (2 * core) / plan.cores);
}
