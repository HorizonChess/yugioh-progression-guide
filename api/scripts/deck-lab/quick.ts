// Deck lab: a small quick test of one idea: main decks from the same saved collections as an older builder's.
//   OLD=deck-old-a npx tsx scripts/deck-lab/quick.ts save <file.json> <seed> <collections>     collections (half of sets 20 to 60) with the older builder's deck of each
//   npx tsx scripts/deck-lab/quick.ts try <file.json> <out.json> '{"lonersOver":0}'            this builder's decks of them, with those deck weights instead of its own
import { readFileSync, writeFileSync } from 'node:fs';
import { buildMany, poolOf, whenOf } from '@ygo/duel/deck/builder';
import { WEIGHTS } from '@ygo/duel/deck/weights';
import { loadEngine } from '../../src/duel/engine';
import { TIMELINE, cardById, openRun, seededRng } from './pool';

const [what, file, a, b] = process.argv.slice(2), engine = await loadEngine();
type Kept = { set: number; owned: [number, number][]; old: { main: number[]; extra: number[] } };
type Lib = { poolOf: typeof poolOf; buildMany: typeof buildMany };
const best = async (lib: Lib, weights: typeof WEIGHTS, set: number, owned: Map<number, number>) => {
    for (const id of owned.keys()) engine.learn(id, cardById.get(id)!.name);
    const d = (await lib.buildMany(lib.poolOf(engine, owned, new Set(), whenOf(TIMELINE[set - 1]!.tcg_date)), { weights, rng: seededRng(set * 31), keep: 3, starts: 6 }))[0]!;
    return { main: [...d.main], extra: [...d.extra] };
};
if (what === 'save') {
    const from = `../../../duel/src/${process.env.OLD}`, old = (await import(`${from}/builder`)) as Lib, w = ((await import(`${from}/weights`)) as { WEIGHTS: typeof WEIGHTS }).WEIGHTS;
    const rng = seededRng(Number(a) * 7717), out: Kept[] = [];
    for (let k = 0; k < Number(b); k++) {
        const set = k % 2 ? 20 + Math.floor(rng() * 41) : rng() < 0.4 ? 2 + Math.floor(rng() * 18) : 61 + Math.floor(rng() * (TIMELINE.length - 60)), from = rng() < 0.7 ? 0 : Math.floor(rng() * Math.max(0, set - 15)), owned = openRun(from, set - 1, 24, rng).owned;
        out.push({ set, owned: [...owned], old: await best(old, w, set, owned) });
    }
    writeFileSync(file!, JSON.stringify(out));
} else {
    const weights = { ...WEIGHTS, deck: { ...WEIGHTS.deck, ...(JSON.parse(b ?? '{}') as Record<string, number>) } }, kept = JSON.parse(readFileSync(file!, 'utf8')) as Kept[], out = [];
    for (const x of kept) out.push({ set: x.set, old: x.old, new: await best({ poolOf, buildMany }, weights, x.set, new Map(x.owned)) });
    writeFileSync(a!, JSON.stringify(out));
}
process.exit(0);
