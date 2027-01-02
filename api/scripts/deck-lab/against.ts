// Deck lab: this builder's decks against an older one's (a copy of duel/src/deck), from the same packs, the trained bot playing both.
//   OLD=deck-old-a npx tsx scripts/deck-lab/against.ts <seed> <seconds> <sets, as 1,2,4> [packs=15] ['{"atk":0.1}' (weights.early)] [duels at once=48]
import { buildFrom, poolOf, whenOf } from '@ygo/duel/deck/builder';
import { WEIGHTS } from '@ygo/duel/deck/weights';
import { loadEngine } from '../../src/duel/engine';
import { netPilot } from './net-pilot';
import { TIMELINE, cardById, openRun, seededRng } from './pool';

const [seed = '1', seconds = '60', sets = '1', packs = '15', idea = '{}', atOnce = '48'] = process.argv.slice(2), from = `../../../duel/src/${process.env.OLD}`;
const old = (await import(`${from}/builder`)) as { buildFrom: typeof buildFrom; poolOf: typeof poolOf }, was = ((await import(`${from}/weights`)) as { WEIGHTS: typeof WEIGHTS }).WEIGHTS;
const engine = await loadEngine(), play = await netPilot(engine), rng = seededRng(Number(seed)), list = sets.split(',').map(Number);
const weights = { ...WEIGHTS, early: { atk: 0, def: 0, big: 0, arms: 0, monsters: 0, ...WEIGHTS.early, ...(JSON.parse(idea) as object) } };
const won: Record<string, [number, number]> = {}, queue: (() => Promise<void>)[] = [], end = performance.now() + Number(seconds) * 1000;
let turn = 0, errors = 0, same = 0;
function another() {
    const set = list[turn++ % list.length]!, run = openRun(0, set - 1, Number(packs), rng), when = whenOf(TIMELINE[set - 1]!.tcg_date);
    for (const id of run.owned.keys()) engine.learn(id, cardById.get(id)!.name);
    const decks = [[buildFrom, poolOf, weights], [old.buildFrom, old.poolOf, was]].map(([build, pool, w]) => {
        const p = (pool as typeof poolOf)(engine, run.owned, new Set(), when), d = (build as typeof buildFrom)(p, { weights: w as typeof WEIGHTS, rng })!, canon = new Map(p.cards.concat(p.extras.map((e) => e.p)).map((x) => [x.code, x.canon]));
        return { main: d.main.map((c) => canon.get(c)!), extra: d.extra.map((c) => canon.get(c)!) };
    });
    if (String([...decks[0]!.main].sort()) === String([...decks[1]!.main].sort())) { same++; return; }
    for (const first of [0, 1]) for (let k = 0; k < 2; k++) queue.push(async () => {
        const seeds = [1, 2, 3, 4].map(() => String(1 + Math.floor(rng() * 2 ** 48))) as [string, string, string, string];
        const w = await play(first === 0 ? [decks[0]!, decks[1]!] : [decks[1]!, decks[0]!], run.mode, seeds);
        if (w === null) return;
        const s = (won[set] ??= [0, 0]);
        s[1]++;
        if (w === first) s[0]++;
    });
}
await Promise.all(Array.from({ length: Number(atOnce) }, async () => {
    while (performance.now() < end) {
        if (!queue.length) another();
        await queue.shift()?.().catch((e: unknown) => { if (errors++ < 3) console.error(String(e).slice(0, 200)); });
    }
}));
const all = Object.values(won).reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0]), pct = ([w, n]: number[]) => `${((100 * w!) / n!).toFixed(1)}% of ${n} ±${(100 / Math.sqrt(n!)).toFixed(1)}`;
console.log(`${idea} all ${pct(all)} | ${Object.entries(won).map(([s, x]) => `set ${s}: ${pct(x)}`).join(' | ')}${same ? ` | ${same} the same` : ''}${errors ? ` | ${errors} ERRORS` : ''}`);
process.exit(0);
