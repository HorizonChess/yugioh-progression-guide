// Deck lab: what the builder measures in a deck, as one row to learn from.
import { FEATURES, measure, type DeckWeights, type Pool } from '@ygo/duel/deck/builder';
import * as W from '@ygo/duel/deck/weights';

const round = (x: number) => Math.round(x * 1000) / 1000;

/** FEATURES, the kind of deck and how much it is one (squared), and how many live copies of each card. */
export function row(pool: Pool, deck: { main: number[] }) {
    const at = new Map(pool.cards.map((p, i) => [p.code, i]));
    const n = new Uint8Array(pool.cards.length);
    for (const c of deck.main) n[at.get(c)!]!++;
    const has = [...n.keys()].filter((i) => n[i]);
    const f = new Float64Array(FEATURES.length), live = new Float64Array(n.length);
    const kind = measure(pool, has, n, f, live);
    return { ...(kind ? { k: [kind.plan.name, round(kind.has * kind.has)] as [string, number] } : {}), f: [...f].map(round), c: has.map((i) => [pool.cards[i]!.canon, round(live[i]! * n[i]!)] as [number, number]) };
}

/** What the lab's decks are built by: the learned weights, or halfway to the hand-made ones with MIX=1 (to try what the last round's pilot couldn't use). */
export function startingWeights(): DeckWeights {
    const learned = (W as { WEIGHTS?: DeckWeights }).WEIGHTS ?? W.HAND_WEIGHTS;
    if (!process.env.MIX) return learned;
    const half = (a: Record<string, number>, b: Record<string, number>) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, ((a[k] ?? 0) + (b[k] ?? 0)) / 2]));
    return { ...learned, deck: half(learned.deck, W.HAND_WEIGHTS.deck), traits: half(learned.traits, W.HAND_WEIGHTS.traits), cards: half(learned.cards, {}) };
}
