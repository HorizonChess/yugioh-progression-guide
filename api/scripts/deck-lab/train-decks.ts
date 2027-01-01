// Deck lab: decks for the self-play project to learn to pilot: what rivals build along many roads (every deck they keep), and the
// placed tournament decks. Rivals of some roads, and every sixth tournament deck, are held out for judging.
//   npx tsx scripts/deck-lab/train-decks.ts <out.json> <first seed> <roads>     (each road: a few stops, early ones likelier)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { whenOf } from '@ygo/duel/deck/builder';
import { newMind, rethink } from '@ygo/duel/deck/mind';
import { WEIGHTS } from '@ygo/duel/deck/weights';
import { loadEngine } from '../../src/duel/engine';
import { TIMELINE, cardById, openRun, seededRng } from './pool';

interface Row { name: string; kind: string; day: number; from: 'rival' | 'tournament'; held: boolean; main: number[]; extra: number[] }
const [out, first = '1', roads = '20'] = process.argv.slice(2);
const day = (s: string) => Math.round(Date.parse(s) / 86400_000), rows: Row[] = [];
if (out!.includes('tournament')) {
    const file = new URL('./data/tournaments.jsonl', import.meta.url);
    if (existsSync(file)) readFileSync(file, 'utf-8').split('\n').filter(Boolean).forEach((l, i) => {
        const d = JSON.parse(l) as { format: string; date: string; kind: string; main: number[]; extra: number[] };
        rows.push({ name: `${d.kind} (${d.format}) ${i}`, kind: d.kind, day: day(d.date), from: 'tournament', held: i % 6 === 5, main: d.main, extra: d.extra });
    });
} else {
    const engine = await loadEngine();
    for (let seed = Number(first); seed < Number(first) + Number(roads); seed++) {
        const rng = seededRng(seed * 7919), last = TIMELINE.length - 1, from = rng() < 0.5 ? 0 : Math.floor(rng() * last), owned = new Map<number, number>();
        const stops = new Set([0, 1, 2, 4, 7, 12, 19, 30].map((x) => x + Math.floor(rng() * (1 + x / 3))));
        let mind = newMind();
        for (let i = from; i <= Math.min(last, from + Math.max(...stops)); i++) {
            for (const [id, n] of openRun(i, i, 24, rng).owned) { engine.learn(id, cardById.get(id)!.name); owned.set(id, (owned.get(id) ?? 0) + n); }
            if (!stops.has(i - from)) continue;
            mind = await rethink(engine, mind, owned, new Set(), { weights: WEIGHTS, rng, when: whenOf(TIMELINE[i]!.tcg_date) });
            mind.decks.forEach((d, k) => rows.push({ name: `rival ${seed}.${i + 1}.${k} ${d.plan ?? 'mixed'}`, kind: d.plan ?? 'mixed', day: day(TIMELINE[i]!.tcg_date!), from: 'rival', held: seed % 5 === 0, main: [...d.main], extra: [...d.extra] }));
        }
        console.log(`road ${seed}: ${rows.length} decks`);
    }
}
writeFileSync(out!, JSON.stringify(rows));
process.exit(0);
