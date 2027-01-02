// Deck lab: the bot against itself with decks it built, counting what looks silly (watch.ts), and which cards leave their user worse off.
//   npx tsx scripts/deck-lab/silly.ts <seed> <seconds> <sets, as 5,10,20> [packs=15] [duels at once=32]
import { buildFrom, poolOf, whenOf } from '@ygo/duel/deck/builder';
import { WEIGHTS } from '@ygo/duel/deck/weights';
import { loadEngine } from '../../src/duel/engine';
import { netPilot } from './net-pilot';
import { TIMELINE, cardById, openRun, seededRng } from './pool';
import { tally, watch } from './watch';

const [seed = '1', seconds = '50', sets = '5,10,20', packs = '15', atOnce = '32'] = process.argv.slice(2), rng = seededRng(Number(seed)), list = sets.split(',').map(Number);
const engine = await loadEngine(), sum = tally(), lines: string[] = [], cards = new Map<number, { n: number; gain: number; worst: number; at: string }>(), end = performance.now() + Number(seconds) * 1000;
const play = await netPilot(engine, undefined, (d) => watch(d, [true, true], sum, (l) => lines.push(l), (code, gain, at) => {
    const c = cards.get(code) ?? { n: 0, gain: 0, worst: Infinity, at: '' };
    c.n++;
    c.gain += gain;
    if (gain < c.worst) Object.assign(c, { worst: gain, at });
    cards.set(code, c);
}));
let duels = 0, turn = 0, errors = 0;
await Promise.all(Array.from({ length: Number(atOnce) }, async () => {
    while (performance.now() < end) {
        const set = list[turn++ % list.length]!, when = whenOf(TIMELINE[set - 1]!.tcg_date), runs = [0, 1].map(() => openRun(0, set - 1, Number(packs), rng));
        const decks = runs.map((run) => {
            for (const id of run.owned.keys()) engine.learn(id, cardById.get(id)!.name);
            const p = poolOf(engine, run.owned, new Set(), when), d = buildFrom(p, { weights: WEIGHTS, rng })!, canon = new Map(p.cards.concat(p.extras.map((e) => e.p)).map((x) => [x.code, x.canon]));
            return { main: d.main.map((c) => canon.get(c)!), extra: d.extra.map((c) => canon.get(c)!) };
        }) as Parameters<typeof play>[0];
        const seeds = [1, 2, 3, 4].map(() => String(1 + Math.floor(rng() * 2 ** 48))) as [string, string, string, string];
        await play(decks, runs[0]!.mode, seeds).then(() => duels++, (e: unknown) => { if (errors++ < 3) console.error(String(e).slice(0, 200)); });
    }
}));
console.log(lines.slice(0, 40).join('\n'));
console.log('\nWorst for their user, on average (at least 4 uses):');
for (const [code, c] of [...cards].filter(([, c]) => c.n >= 4).sort((a, b) => a[1].gain / a[1].n - b[1].gain / b[1].n).slice(0, 25)) console.log(`  ${engine.name(code)}: ${(c.gain / c.n).toFixed(0)} over ${c.n}; worst ${c.worst}: ${c.at}`);
console.log({ duels, errors, ...sum });
process.exit(0);
