// Deck lab: what the deck builder reads from cards' scripts.   npx tsx scripts/deck-lab/show-profile.ts "Card Name" ...
// With no names: how many cards of the pool it reads something from, and how long that takes.
import { readFileSync } from 'node:fs';
import type { Card } from '@ygo/shared';
import { profileOf, isParticular } from '@ygo/duel/deck/profile';
import { loadEngine } from '../../src/duel/engine';

const engine = await loadEngine();
const names = process.argv.slice(2);
for (const n of names) {
    const p = profileOf(engine, engine.codeByName(n)!)!;
    const does = Object.entries(p.does).filter(([, v]) => v).map(([k, v]) => (v === true ? k : `${k}=${v}`)).join(' ');
    console.log(`\n${n}: ${does}${p.special ? ' SPECIAL' : ''}${p.selfSummon ? ' self-summon' : ''}${p.recipe ? ` recipe ${JSON.stringify(p.recipe)}` : ''}`);
    for (const l of p.links) console.log(`   ${l.role}${l.need ? '!' : ''} x${l.count} zones ${l.zones.toString(16)} ${JSON.stringify(l.any)}`);
}
if (!names.length) {
    const { cards } = JSON.parse(readFileSync(new URL('./data/cards.json', import.meta.url), 'utf-8')) as { cards: Card[] };
    const t = performance.now();
    let known = 0, links = 0, particular = 0;
    const missing: string[] = [], recipes = { ok: 0, other: 0 };
    for (const c of cards) {
        engine.learn(c.id, c.name);
        const p = profileOf(engine, c.id);
        if (!p) { missing.push(c.name); continue; }
        known++;
        if (p.links.length) links++;
        if (p.links.some(isParticular)) particular++;
        if (p.recipe) recipes[p.recipe.kind === 'other' ? 'other' : 'ok']++;
    }
    console.log({ cards: cards.length, known, links, particular, recipes, missing: missing.slice(0, 20), missingCount: missing.length, ms: Math.round(performance.now() - t) });
}
