// Deck lab: play.ts with the trained bot (the one players meet) playing both decks, many duels at once (net-pilot.ts).
//   npx tsx scripts/deck-lab/play-net.ts <out.jsonl> <seed> <seconds> [noise=0.35] [duels at once=48]
import { appendFileSync } from 'node:fs';
import type { DuelModeId } from '@ygo/shared';
import { buildFrom, poolOf } from '@ygo/duel/deck/builder';
import { loadEngine } from '../../src/duel/engine';
import { netPilot } from './net-pilot';
import { cardById, randomRun, seededRng } from './pool';
import { row, startingWeights } from './row';

const [out, seedArg, secondsArg, noiseArg = '0.35', atOnceArg = '48'] = process.argv.slice(2);
const engine = await loadEngine();
const play = await netPilot(engine);
const rng = seededRng(Number(seedArg));
const weights = startingWeights();
const noise = Number(noiseArg);

interface Group { from: number; to: number; mode: DuelModeId; decks: ReturnType<typeof row>[]; lists: { main: number[]; extra: number[] }[]; played: [number, number, number][]; left: number }
const waiting: { group: Group; a: number; b: number }[] = [];
let games = 0, errors = 0;

/** Another collection: a few decks from it, and every pair of them to play, each going first once. */
function another() {
    const run = randomRun(rng);
    for (const id of run.owned.keys()) engine.learn(id, cardById.get(id)!.name);
    const pool = poolOf(engine, run.owned);
    const decks = Array.from({ length: 6 }, (_, i) => buildFrom(pool, { weights, rng, noise: i === 0 ? 0.02 : noise * (0.4 + rng()), shapeNoise: i === 0 ? 0 : 0.6 * noise, starts: 1 + Math.floor(rng() * 3), shortlist: 110 })!).filter(Boolean);
    if (decks.length < 2) return;
    const canon = new Map(pool.cards.concat(pool.extras.map((e) => e.p)).map((p) => [p.code, p.canon]));
    const lists = decks.map((d) => ({ main: d.main.map((c) => canon.get(c)!), extra: d.extra.map((c) => canon.get(c)!) }));
    const group: Group = { from: run.from, to: run.to, mode: run.mode, decks: decks.map((d) => row(pool, d)), lists, played: [], left: 0 };
    for (let a = 0; a < decks.length; a++) for (let b = 0; b < decks.length; b++) if (a !== b) { group.left++; waiting.push({ group, a, b }); }
}
const begun = performance.now(), end = begun + Number(secondsArg) * 1000;
const save = (g: Group) => { if (g.played.length) appendFileSync(out!, JSON.stringify({ from: g.from, to: g.to, decks: g.decks, played: g.played }) + '\n'); };
const unfinished = new Set<Group>();
await Promise.all(Array.from({ length: Number(atOnceArg) }, async () => {
    while (performance.now() < end) {
        if (!waiting.length) another();
        const x = waiting.shift();
        if (!x) continue;
        unfinished.add(x.group);
        try {
            const w = await play([x.group.lists[x.a]!, x.group.lists[x.b]!], x.group.mode, [1, 2, 3, 4].map(() => String(1 + Math.floor(rng() * 2 ** 48))) as [string, string, string, string]);
            if (w !== null) x.group.played.push([x.a, x.b, w]);
        } catch (e) {
            if (errors++ < 3) console.log(String(e).slice(0, 200));
        }
        games++;
        if (--x.group.left === 0) { save(x.group); unfinished.delete(x.group); }
    }
}));
for (const g of unfinished) save(g);
console.log(`${games} games, ${errors} errors, ${((performance.now() - begun) / 1000).toFixed(0)} s`);
process.exit(0);
