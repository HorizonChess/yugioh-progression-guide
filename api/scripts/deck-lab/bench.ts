// Deck lab: how the builder's decks do against simpler ways of building from the same cards, the trained bot playing both.
//   [PLAN=0.8] [SETS=8,19] npx tsx scripts/deck-lab/bench.ts <seed> <seconds> [duels at once=48]   (PLAN: another worth for following a plan; SETS: only these)
//       prints one JSON line: { era|way: [won, played] }
import { poolOf, buildFrom, traitsOf, whenOf, TRAITS, type Pool } from '@ygo/duel/deck/builder';
import { HAND_WEIGHTS, WEIGHTS } from '@ygo/duel/deck/weights';
import { T, type Profile } from '@ygo/duel/deck/profile';
import { loadEngine } from '../../src/duel/engine';
import { netPilot } from './net-pilot';
import { cardById, openRun, seededRng, TIMELINE } from './pool';

const [seed = '1', seconds = '60', atOnce = '48'] = process.argv.slice(2);
const engine = await loadEngine(), play = await netPilot(engine), rng = seededRng(Number(seed));
const MINE = process.env.PLAN ? { ...WEIGHTS, deck: { ...WEIGHTS.deck, plan: Number(process.env.PLAN) } } : WEIGHTS;
const ERAS = ([['1 set', 0, 0], ['3 sets', 0, 2], ['8 sets', 0, 7], ['19 sets', 0, 18], ['late', 50, 58]] as [string, number, number][]).filter(([n]) => !process.env.SETS || process.env.SETS.split(',').includes(n.split(' ')[0]!));

const take = (pool: Pool, order: number[], many: (i: number) => boolean, size: number, into: number[]) => {
    for (const i of order) { if (!many(i)) continue; for (let k = 0; k < pool.max[i]! && into.length < size; k++) into.push(pool.cards[i]!.code); }
};
const worth = (p: Profile, w = WEIGHTS, now?: number) => { const t = traitsOf(p, now); return TRAITS.reduce((s, k) => s + t[k] * (w.traits[k] ?? 0), w.cards[p.canon] ?? 0); };
/** The ways to beat: no thought at all, the best-scored cards whatever they do together, and the deck most people start with. */
const WAYS: Record<string, (pool: Pool) => number[]> = {
    random: (pool) => { const all = pool.cards.flatMap((p, i) => Array<number>(pool.max[i]!).fill(p.code)); for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [all[i], all[j]] = [all[j]!, all[i]!]; } return all.slice(0, 40); },
    'top score': (pool) => { const out: number[] = []; take(pool, pool.cards.map((_, i) => i).sort((a, b) => worth(pool.cards[b]!, WEIGHTS, pool.now) - worth(pool.cards[a]!, WEIGHTS, pool.now)), () => true, 40, out); return out; },
    'beginner': (pool) => {
        // The strongest 17 small monsters, 3 big ones, and the 20 most useful Spells and Traps.
        const at = pool.cards.map((_, i) => i), atk = [...at].sort((a, b) => pool.cards[b]!.atk - pool.cards[a]!.atk), use = [...at].sort((a, b) => worth(pool.cards[b]!, HAND_WEIGHTS) - worth(pool.cards[a]!, HAND_WEIGHTS));
        const mon = (i: number) => !!(pool.cards[i]!.type & T.MONSTER) && !pool.cards[i]!.special, out: number[] = [];
        take(pool, atk, (i) => mon(i) && pool.cards[i]!.level <= 4, 17, out);
        take(pool, atk, (i) => mon(i) && pool.cards[i]!.level > 4, 20, out);
        take(pool, use, (i) => !(pool.cards[i]!.type & T.MONSTER), 40, out);
        return out;
    },
};
const score: Record<string, [number, number]> = {};
const end = performance.now() + Number(seconds) * 1000;
let errors = 0, turn = 0;
const queue: (() => Promise<void>)[] = [];
function another() {
    const [era, from, to] = ERAS[turn++ % ERAS.length]!;
    const run = openRun(from, to, 24, rng);
    for (const id of run.owned.keys()) engine.learn(id, cardById.get(id)!.name);
    const pool = poolOf(engine, run.owned, new Set(), whenOf(TIMELINE[to]!.tcg_date)), mine = buildFrom(pool, { weights: MINE, rng });
    if (!mine) return;
    const canon = new Map(pool.cards.concat(pool.extras.map((e) => e.p)).map((p) => [p.code, p.canon]));
    const list = (main: number[], extra: number[] = mine.extra) => ({ main: main.map((c) => canon.get(c)!), extra: extra.map((c) => canon.get(c)!) });
    for (const [way, make] of Object.entries(WAYS)) {
        if (process.env.WAY && way !== process.env.WAY) continue;
        const theirs = make(pool);
        if (theirs.length < 40) continue;
        for (const first of [0, 1]) for (let k = 0; k < 2; k++) queue.push(async () => {
            const seeds = [1, 2, 3, 4].map(() => String(1 + Math.floor(rng() * 2 ** 48))) as [string, string, string, string];
            const w = await play(first === 0 ? [list(mine.main), list(theirs)] : [list(theirs), list(mine.main)], run.mode, seeds);
            if (w === null) return;
            const s = (score[`${era}|${way}`] ??= [0, 0]);
            s[1]++;
            if (w === first) s[0]++;
        });
    }
}
await Promise.all(Array.from({ length: Number(atOnce) }, async () => {
    while (performance.now() < end) {
        if (!queue.length) another();
        await queue.shift()?.().catch((e: unknown) => { if (errors++ < 3) console.error(String(e).slice(0, 200)); });
    }
}));
console.log(JSON.stringify({ score, errors, sets: TIMELINE.length }));
process.exit(0);
