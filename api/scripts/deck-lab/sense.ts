// Deck lab: the bot with its common sense (duel/src/net/sense.ts) against itself without, from packs of their own, sides swapped.
//   npx tsx scripts/deck-lab/sense.ts <seed> <seconds> <sets, as 1,2,4> [packs=15] [duels at once=32]
import { buildFrom, poolOf, whenOf } from '@ygo/duel/deck/builder';
import { WEIGHTS } from '@ygo/duel/deck/weights';
import { senseTuning } from '@ygo/duel/net/sense';
import { DuelSession } from '@ygo/duel/session';
import { loadEngine } from '../../src/duel/engine';
import { netPilot } from './net-pilot';
import { TIMELINE, cardById, openRun, seededRng } from './pool';

const [seed = '1', seconds = '60', sets = '1', packs = '15', atOnce = '32'] = process.argv.slice(2), rng = seededRng(Number(seed)), list = sets.split(',').map(Number);
const engine = await loadEngine(), blind = new WeakMap<DuelSession, number>(), coming: number[] = [];
senseTuning.without = (duel, team) => blind.get(duel) === team;
const play = await netPilot(engine, undefined, (d) => blind.set(d, coming.shift()!)), won: Record<string, [number, number]> = {}, end = performance.now() + Number(seconds) * 1000;
type Deck = { main: number[]; extra: number[] };
const queue: { set: number; decks: [Deck, Deck]; mode: Parameters<typeof play>[1]; without: 0 | 1; seeds: [string, string, string, string] }[] = [];
let turn = 0, errors = 0;
function another() {
    const set = list[turn++ % list.length]!, when = whenOf(TIMELINE[set - 1]!.tcg_date), runs = [0, 1].map(() => openRun(0, set - 1, Number(packs), rng));
    const [a, b] = runs.map((run) => {
        for (const id of run.owned.keys()) engine.learn(id, cardById.get(id)!.name);
        const p = poolOf(engine, run.owned, new Set(), when), d = buildFrom(p, { weights: WEIGHTS, rng })!, canon = new Map(p.cards.concat(p.extras.map((e) => e.p)).map((x) => [x.code, x.canon]));
        return { main: d.main.map((c) => canon.get(c)!), extra: d.extra.map((c) => canon.get(c)!) };
    }) as [Deck, Deck];
    for (const decks of [[a, b], [b, a]] as [Deck, Deck][]) {
        const seeds = [1, 2, 3, 4].map(() => String(1 + Math.floor(rng() * 2 ** 48))) as [string, string, string, string];
        for (const without of [0, 1] as const) queue.push({ set, decks, mode: runs[0]!.mode, without, seeds });
    }
}
await Promise.all(Array.from({ length: Number(atOnce) }, async () => {
    while (performance.now() < end) {
        if (!queue.length) another();
        const g = queue.shift()!;
        coming.push(g.without);
        const w = await play(g.decks, g.mode, g.seeds).catch((e: unknown) => { if (errors++ < 3) console.error(String(e).slice(0, 200)); return null; });
        if (w === null) continue;
        const s = (won[g.set] ??= [0, 0]);
        s[1]++;
        if (w !== g.without) s[0]++;
    }
}));
const pct = ([w, n]: number[]) => `${((100 * w!) / n!).toFixed(1)}% of ${n} ±${(100 / Math.sqrt(n!)).toFixed(1)}`, all = Object.values(won).reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0]);
console.log(`with common sense: ${pct(all)} | ${Object.entries(won).map(([s, x]) => `set ${s}: ${pct(x)}`).join(' | ')}${errors ? ` | ${errors} ERRORS` : ''}`);
process.exit(0);
