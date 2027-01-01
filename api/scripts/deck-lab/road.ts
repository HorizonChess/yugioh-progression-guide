// Deck lab: one rival along the road, alone: what it plays after each of these sets. Writes JSON for draw-decks.mjs.
//   npx tsx scripts/deck-lab/road.ts <out.json> [sets=1,2,3,19] [seed=1] [packs=24]      (JUMP=1: it only thinks at those sets, which is much faster)
import { writeFileSync } from 'node:fs';
import { copiesAllowed } from '@ygo/shared';
import { whenOf } from '@ygo/duel/deck/builder';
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
    if (process.env.JUMP && !want.includes(i + 1)) continue;
    const t = performance.now();
    mind = await rethink(engine, mind, owned, new Set(), { weights: WEIGHTS, rng, when: whenOf(TIMELINE[i]!.tcg_date) });
    const deck = chooseDeck(mind)!;
    // Every deck comes out of its own packs: never a copy it didn't pull (two printings of a card are one card).
    const have = new Map<string, number>();
    for (const [id, n] of owned) { const name = cardById.get(id)!.name; have.set(name, (have.get(name) ?? 0) + n); }
    for (const d of mind.decks) {
        const runs = new Map<string, number>();
        for (const id of [...d.main, ...d.extra, ...d.side]) { const name = cardById.get(id)!.name; runs.set(name, (runs.get(name) ?? 0) + 1); }
        const limits = whenOf(TIMELINE[i]!.tcg_date).limits!, count = new Map<number, number>();
        for (const id of [...d.main, ...d.extra, ...d.side]) count.set(id, (count.get(id) ?? 0) + 1);
        for (const [id, n] of count) if (n > copiesAllowed(limits, id)) throw new Error(`${n} ${cardById.get(id)!.name} in a deck: the banlist allows ${copiesAllowed(limits, id)}`);
        for (const [name, n] of runs) if (n > Math.min(3, have.get(name) ?? 0)) throw new Error(`${n} ${name} in a deck, ${have.get(name) ?? 0} owned`);
    }
    console.log(`${i + 1}. ${TIMELINE[i]!.set_name}: ${owned.size} different cards, ${(performance.now() - t).toFixed(0)} ms, decks ${mind.decks.map((d) => `${d.id === deck.id ? '*' : ''}${d.plan ?? 'mixed'} ${d.score.toFixed(2)}`).join(' ')}`);
    if (!want.includes(i + 1)) continue;
    const info = (id: number) => { const c = cardById.get(id)!; return { id, name: c.name, type: c.type, level: c.level ?? 0, atk: c.atk ?? 0, img: c.card_images?.[0]?.id ?? id }; };
    shots.push({ n: i + 1, set: TIMELINE[i]!.set_name, cards: [...owned.values()].reduce((a, b) => a + b, 0), different: owned.size, plan: deck.plan ?? 'mixed', main: deck.main.map(info), extra: deck.extra.map(info), side: deck.side.map(info), others: mind.decks.filter((d) => d.id !== deck.id).map((d) => ({ plan: d.plan ?? 'mixed', main: d.main.map(info), extra: d.extra.map(info) })) });
    writeFileSync(out!, JSON.stringify(shots));
}
process.exit(0);
