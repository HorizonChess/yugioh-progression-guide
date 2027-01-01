/* global process, console */
// Deck lab: road.ts's decks as text, to read many at a glance.   node scripts/deck-lab/read.mjs <road.json>...
import { readFileSync } from 'node:fs';
const list = (m) => { const k = {}; for (const c of m) { const t = c.name + (c.level ? ` L${c.level} ${c.atk}` : ''); k[t] = (k[t] || 0) + 1; } return Object.entries(k).map(([a, b]) => `${b} ${a}`).join(', '); };
for (const file of process.argv.slice(2)) for (const d of JSON.parse(readFileSync(file, 'utf8'))) {
    console.log(`\n## ${file.split('/').pop()} after set ${d.n}\n* ${d.plan}: ${list(d.main)} | EXTRA ${list(d.extra)}`);
    for (const o of d.others) console.log(`  ${o.plan}: ${list(o.main)} | EXTRA ${list(o.extra)}`);
}
