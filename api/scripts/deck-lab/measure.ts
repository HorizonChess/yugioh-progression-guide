// Deck lab: games already played, measured again after the builder learned to measure something new ("plan").
//   npx tsx scripts/deck-lab/measure.ts <out.jsonl> <games.jsonl>...
import { readFileSync, writeFileSync } from 'node:fs';
import { FEATURES, measure, poolOf } from '@ygo/duel/deck/builder';
import { loadEngine } from '../../src/duel/engine';
import { TIMELINE } from './pool';
const engine = await loadEngine(), [out, ...files] = process.argv.slice(2), lines: string[] = [];
const first = FEATURES.indexOf('plan'), last = first + 2;
const r = (x: number) => Math.round(x * 1000) / 1000;
for (const file of files) for (const line of readFileSync(file, 'utf-8').split('\n')) {
    if (!line) continue;
    const g = JSON.parse(line) as { to: number; decks: { f: number[]; c: [number, number][] }[] };
    for (const d of g.decks) {
        // Dead copies were recorded as part of a copy: the nearest whole number that's at least one.
        const own = new Map<number, number>(d.c.map(([c, x]) => [c, Math.max(1, Math.ceil(x - 0.01))]));
        const pool = poolOf(engine, own, undefined, { year: Number(TIMELINE[g.to]!.tcg_date.slice(0, 4)) }), n = Uint8Array.from(pool.max), f = new Float64Array(FEATURES.length), live = new Float64Array(n.length);
        // (The plan is measured against what the deck itself holds.)
        measure(pool, [...n.keys()], n, f, live);
        if (d.f.length > FEATURES.length - 2) d.f.splice(first, d.f.length - (FEATURES.length - 2));
        d.f.splice(first, 0, ...[...f.slice(first, last)].map(r));
    }
    lines.push(JSON.stringify(g));
}
writeFileSync(out!, lines.join('\n')); console.log(lines.length); process.exit(0);
