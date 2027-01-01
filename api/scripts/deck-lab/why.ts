// Deck lab: why a rival didn't play a card: the small monsters it owned at a stop of a road, by what the builder thinks each is worth, and when people played them.
//   npx tsx scripts/deck-lab/why.ts [set=19] [seed=12] [most=60]
import { readFileSync } from 'node:fs';
import { TRAITS, poolOf, traitsOf, whenOf } from '@ygo/duel/deck/builder';
import { T, canonOf } from '@ygo/duel/deck/profile';
import { WEIGHTS } from '@ygo/duel/deck/weights';
import { loadEngine } from '../../src/duel/engine';
import { TIMELINE, cardById, openRun, seededRng } from './pool';

const [set = '19', seed = '12', most = '60'] = process.argv.slice(2);
const engine = await loadEngine(), rng = seededRng(Number(seed)), owned = new Map<number, number>();
for (let i = 0; i < Number(set); i++) for (const [id, n] of openRun(i, i, 24, rng).owned) { engine.learn(id, cardById.get(id)!.name); owned.set(id, (owned.get(id) ?? 0) + n); }
const when = whenOf(TIMELINE[Number(set) - 1]!.tcg_date), pool = poolOf(engine, owned, new Set(), when), now = when.year;
console.log(`built in ${now}`);
const decks = readFileSync(new URL('./data/tournaments.jsonl', import.meta.url), 'utf-8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { date: string; main: number[] });
const years = new Map<string, Set<number>[]>();
for (const d of decks) { const y = d.date.slice(0, 4); years.set(y, [...(years.get(y) ?? []), new Set(d.main.map((c) => canonOf(engine, c)))]); }
const rows = pool.cards.map((p, i) => { const t = traitsOf(p, now); return { p, n: pool.max[i]!, own: WEIGHTS.cards[p.canon] ?? 0, played: t.played * WEIGHTS.traits.played!, all: TRAITS.reduce((s, k) => s + t[k] * (WEIGHTS.traits[k] ?? 0), WEIGHTS.cards[p.canon] ?? 0) }; })
    .filter(({ p }) => p.type & T.MONSTER && p.level <= 4 && !p.special).sort((a, b) => b.all - a.all);
for (const [i, r] of rows.slice(0, Number(most)).entries()) console.log(`${String(i + 1).padStart(3)} ${r.p.type & T.EFFECT ? ' ' : 'N'} ${engine.name(r.p.code).slice(0, 34).padEnd(34)} ${r.p.atk}/${r.p.def} x${r.n}  ${r.all.toFixed(2)} (itself ${r.own.toFixed(2)}, played ${r.played.toFixed(2)})  ${['2002', '2003', '2004', '2005', '2006', '2007'].map((y) => { const l = years.get(y) ?? []; return `${Math.round((100 * l.filter((s) => s.has(r.p.canon)).length) / Math.max(1, l.length))}`.padStart(3); }).join(' ')}`);
process.exit(0);
