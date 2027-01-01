// Deck lab: builds a deck and prints it.   npx tsx scripts/deck-lab/show-deck.ts <from set> <to set> [seed] [hand]
import { TIMELINE, openRun, seededRng } from './pool';
import { loadEngine } from '../../src/duel/engine';
import { buildDeck } from '@ygo/duel/deck/builder';
import * as W from '@ygo/duel/deck/weights';
import { cardById } from './pool';

const engine = await loadEngine();
const [from = '0', to = '0', seed = '1', which] = process.argv.slice(2);
const run = openRun(Number(from), Number(to), 24, seededRng(Number(seed)));
for (const id of run.owned.keys()) engine.learn(id, cardById.get(id)!.name);
const weights = which === 'hand' ? W.HAND_WEIGHTS : (W as { WEIGHTS?: typeof W.HAND_WEIGHTS }).WEIGHTS ?? W.HAND_WEIGHTS;
const t = performance.now();
buildDeck(engine, run.owned, new Set(), { weights, rng: seededRng(1) });
const t2 = performance.now();
const deck = buildDeck(engine, run.owned, new Set(), { weights, rng: seededRng(1) })!;
console.log(`${TIMELINE[run.from]!.set_name} to ${TIMELINE[run.to]!.set_name} (${run.mode}), ${run.owned.size} different cards; built in ${(t2 - t).toFixed(0)} ms, then ${(performance.now() - t2).toFixed(0)} ms; score ${deck.score.toFixed(2)}`);
const list = (ids: number[]) => [...new Set(ids)].map((id) => { const c = cardById.get(id)!; return `${ids.filter((x) => x === id).length} ${c.name}${c.type.includes('Monster') ? ` (L${c.level} ${c.atk})` : c.type === 'Trap Card' ? ' [T]' : ' [S]'}`; }).sort((a, b) => Number(/\[/.test(a)) - Number(/\[/.test(b))).join(', ');
console.log('MAIN', deck.main.length, list(deck.main), '\nEXTRA', list(deck.extra), '\nSIDE', list(deck.side));
