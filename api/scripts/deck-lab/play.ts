// Deck lab: decks built from the same kind of collection play each other, to learn what wins.
//   npx tsx scripts/deck-lab/play.ts <out.jsonl> <seed> <seconds> [pilot=plain] [noise=0.35]
// Each line: the decks of one collection (what the builder measured in each) and the games between them.
import { appendFileSync } from 'node:fs';
import { DUEL_RULES, DuelSession } from '@ygo/duel/session';
import { buildFrom, poolOf } from '@ygo/duel/deck/builder';
import { loadEngine } from '../../src/duel/engine';
import { cardById, randomRun, seededRng } from './pool';
import { row, startingWeights } from './row';

const [out, seedArg, secondsArg, pilot = 'plain', noiseArg = '0.35'] = process.argv.slice(2);
const engine = await loadEngine();
if (pilot !== 'plain') {
    engine.simCore();
    while (!engine.simCore()) await new Promise((r) => setTimeout(r, 10));
}
const rng = seededRng(Number(seedArg));
const weights = startingWeights();
const noise = Number(noiseArg);
const end = performance.now() + Number(secondsArg) * 1000;
let games = 0, errors = 0;
while (performance.now() < end) {
    const run = randomRun(rng);
    for (const id of run.owned.keys()) engine.learn(id, cardById.get(id)!.name);
    const pool = poolOf(engine, run.owned);
    const decks = Array.from({ length: pilot === 'plain' ? 8 : 5 }, (_, i) => buildFrom(pool, { weights, rng, noise: i === 0 ? 0.02 : noise * (0.4 + rng()), shapeNoise: i === 0 ? 0 : 0.3 * noise * 2, starts: 1 + Math.floor(rng() * 3), shortlist: 110 })!).filter(Boolean);
    if (decks.length < 2) continue;
    const played: [number, number, number][] = [];
    for (let a = 0; a < decks.length; a++) for (let b = 0; b < decks.length; b++) {
        if (a === b || performance.now() > end + 5000) continue;
        const duel = new DuelSession(engine, { seed: [1, 2, 3, 4].map(() => String(1 + Math.floor(rng() * 2 ** 48))), mode: run.mode, decks: [decks[a]!, decks[b]!], names: ['A', 'B'], bots: [true, true], botLevel: pilot, rules: DUEL_RULES } as never);
        try {
            duel.start();
            const w = duel.result?.winner;
            if (w === 0 || w === 1) played.push([a, b, w]);
        } catch {
            errors++;
        }
        duel.destroy();
        games++;
    }
    appendFileSync(out!, JSON.stringify({ from: run.from, to: run.to, decks: decks.map((d) => row(pool, d)), played }) + '\n');
}
console.log(`${games} games, ${errors} errors`);
process.exit(0);
