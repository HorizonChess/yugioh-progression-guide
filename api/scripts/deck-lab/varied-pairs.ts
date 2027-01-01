// Deck lab: pairs of decks to learn from, for the self-play project to play (its scripts/play-pairs.ts, much faster than play-net.ts): from
// each collection six decks, the best one and others thrown off in many ways, half of them of sets 40 and later; every pair once.
//   npx tsx scripts/deck-lab/varied-pairs.ts <out.jsonl> <seed> <collections> [noise=0.35]
import { appendFileSync, writeFileSync } from 'node:fs';
import { buildFrom, poolOf, whenOf } from '@ygo/duel/deck/builder';
import { loadEngine } from '../../src/duel/engine';
import { TIMELINE, cardById, openRun, randomRun, seededRng } from './pool';
import { row, startingWeights } from './row';

const [out, seed, count, noiseArg = '0.35'] = process.argv.slice(2), rng = seededRng(Number(seed)), noise = Number(noiseArg);
const engine = await loadEngine(), weights = startingWeights(), last = TIMELINE.length - 1;
writeFileSync(out!, '');
const late = () => { const to = 39 + Math.floor(rng() * (last - 38)); return openRun(rng() < 0.6 ? 0 : Math.floor(rng() * (to - 20)), to, 24, rng); };
for (let k = 0; k < Number(count); k++) {
    const run = rng() < 0.5 ? late() : randomRun(rng);
    for (const id of run.owned.keys()) engine.learn(id, cardById.get(id)!.name);
    const pool = poolOf(engine, run.owned, undefined, whenOf(TIMELINE[run.to]!.tcg_date));
    const decks = Array.from({ length: 6 }, (_, i) => {
        // (How far it goes for plans and packages varies too: that's what the duels are to tell.)
        const w = { ...weights, deck: { ...weights.deck, plan: 1.2 * rng() - 0.2, planReal: 1.2 * rng() - 0.2, company: 0.12 * rng() - 0.02, alone: -0.15 * rng() } };
        return buildFrom(pool, { weights: w, rng, noise: i === 0 ? 0.02 : noise * (0.3 + rng()), shapeNoise: i === 0 ? 0 : 0.6 * noise * rng(), starts: 1 + Math.floor(rng() * 8), shortlist: 110 })!;
    }).filter(Boolean);
    if (decks.length < 2) continue;
    const canon = new Map(pool.cards.concat(pool.extras.map((e) => e.p)).map((p) => [p.code, p.canon]));
    appendFileSync(out!, JSON.stringify({ from: run.from, to: run.to, decks: decks.map((d) => row(pool, d)), lists: decks.map((d) => ({ main: d.main.map((c) => canon.get(c)!), extra: d.extra.map((c) => canon.get(c)!) })) }) + '\n');
}
process.exit(0);
