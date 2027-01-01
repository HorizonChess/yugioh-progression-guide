// Deck lab: one rival along the road, alone: what it plays after each of these sets. Writes JSON for draw-decks.mjs.
//   npx tsx scripts/deck-lab/road.ts <out.json> [sets=1,2,3,19] [seed=1] [packs=24]
import { writeFileSync } from 'node:fs';
import { chooseDeck, newMind, rethink } from '@ygo/duel/deck/mind';
import { WEIGHTS } from '@ygo/duel/deck/weights';
import { loadEngine } from '../../src/duel/engine';
import { TIMELINE, cardById, openRun, seededRng } from './pool';

const [out, sets = '1,2,3,19', seed = '1', packs = '24'] = process.argv.slice(2);
const engine = await loadEngine(), rng = seededRng(Number(seed)), want = sets.split(',').map(Number), owned = new Map<number, number>();
let mind = newMind();
const shots = [];
for (let i = 0; i < Math.max(...want); i++) {
    for (const [id, n] of openRun(i, i, Number(packs), rng).owned) { engine.learn(id, cardById.get(id)!.name); owned.set(id, (owned.get(id) ?? 0) + n); }
    const t = performance.now();
    mind = await rethink(engine, mind, owned, new Set(), { weights: WEIGHTS, rng });
    const deck = chooseDeck(mind)!;
    console.log(`${i + 1}. ${TIMELINE[i]!.set_name}: ${owned.size} different cards, ${(performance.now() - t).toFixed(0)} ms, decks ${mind.decks.map((d) => `${d.id === deck.id ? '*' : ''}${d.score.toFixed(2)}`).join(' ')}`);
    if (!want.includes(i + 1)) continue;
    const info = (id: number) => { const c = cardById.get(id)!; return { id, name: c.name, type: c.type, level: c.level ?? 0, atk: c.atk ?? 0, img: c.card_images?.[0]?.id ?? id }; };
    shots.push({ n: i + 1, set: TIMELINE[i]!.set_name, cards: [...owned.values()].reduce((a, b) => a + b, 0), different: owned.size, main: deck.main.map(info), extra: deck.extra.map(info), side: deck.side.map(info), others: mind.decks.filter((d) => d.id !== deck.id).map((d) => d.main.map(info)) });
}
writeFileSync(out!, JSON.stringify(shots));
process.exit(0);
