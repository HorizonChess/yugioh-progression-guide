// Deck lab: what a rival plays early on, from many openings: the decks of a builder with some weights, in figures, and the first few written out.
//   [OLD=deck-old-a] npx tsx scripts/deck-lab/first.ts [openings=20] [packs=15] [set=1] [first seed=1] ['{"atk":0.06}' (weights.early)] [shown=2]
import { buildFrom, poolOf, whenOf } from '@ygo/duel/deck/builder';
import { WEIGHTS } from '@ygo/duel/deck/weights';
import { loadEngine } from '../../src/duel/engine';
import { TIMELINE, cardById, openRun, seededRng } from './pool';

const [n = '20', packs = '15', set = '1', from = '1', idea = '{}', shown = '2'] = process.argv.slice(2), engine = await loadEngine(), at = Number(set) - 1;
const lib = process.env.OLD ? ((await import(`../../../duel/src/${process.env.OLD}/builder`)) as { buildFrom: typeof buildFrom; poolOf: typeof poolOf }) : { buildFrom, poolOf };
const weights = { ...WEIGHTS, early: { atk: 0, def: 0, big: 0, arms: 0, monsters: 0, ...WEIGHTS.early, ...(JSON.parse(idea) as object) } }, sum: Record<string, number> = {};
const add = (k: string, v: number) => { sum[k] = (sum[k] ?? 0) + v; };
for (let seed = Number(from); seed < Number(from) + Number(n); seed++) {
    const rng = seededRng(seed), owned = openRun(0, at, Number(packs), rng).owned, when = whenOf(TIMELINE[at]!.tcg_date);
    for (const id of owned.keys()) engine.learn(id, cardById.get(id)!.name);
    const main = lib.buildFrom(lib.poolOf(engine, owned, new Set(), when), { weights, rng })!.main.map((id) => cardById.get(id)!), count = new Map<string, number>();
    for (const c of main) count.set(c.name, (count.get(c.name) ?? 0) + 1);
    const monsters = main.filter((c) => /Monster/.test(c.type)), low = monsters.filter((c) => (c.level ?? 0) <= 4), fields = main.filter((c) => c.race === 'Field');
    const body = (c: (typeof main)[number]) => Math.max(c.atk ?? 0, c.def ?? 0);
    add('monsters', monsters.length); add('small monsters: attack', low.reduce((s, c) => s + (c.atk ?? 0), 0) / low.length); add('their better side', low.reduce((s, c) => s + body(c), 0) / low.length);
    add('no effect, both sides under 1300', low.filter((c) => /Normal/.test(c.type) && body(c) < 1300).length); add('no effect, attack under 1000', low.filter((c) => /Normal/.test(c.type) && (c.atk ?? 0) < 1000).length); add('field Spells', fields.length); add('kinds of them', new Set(fields.map((c) => c.name)).size); add('with Tributes', monsters.length - low.length);
    if (seed - Number(from) < Number(shown)) {
        const line = (cs: typeof main) => [...new Set(cs)].map((c) => `${count.get(c.name)! > 1 ? `${count.get(c.name)} ` : ''}${c.name}${/Monster/.test(c.type) ? ` ${c.atk}/${c.def}${/Normal/.test(c.type) ? '' : '*'} ${c.race}` : ''}`).join(', ');
        const bench = [...owned].map(([id, k]) => ({ c: cardById.get(id)!, left: Math.min(3, k) - (count.get(cardById.get(id)!.name) ?? 0) })).filter((x) => x.left > 0 && !/Fusion/.test(x.c.type));
        console.log(`#${seed}  ${line(monsters.sort((a, b) => body(b) - body(a)))}\n    ${line(main.filter((c) => !/Monster/.test(c.type)))}\n    left out: ${bench.filter((x) => /Monster/.test(x.c.type) && (x.c.level ?? 0) <= 4).sort((a, b) => body(b.c) - body(a.c)).slice(0, 10).map((x) => `${x.left} ${x.c.name} ${x.c.atk}/${x.c.def}`).join(', ')} || ${bench.filter((x) => !/Monster/.test(x.c.type)).map((x) => `${x.left} ${x.c.name}`).join(', ')}\n`);
    }
}
console.log(`${process.env.OLD ?? idea}: ${Object.entries(sum).map(([k, v]) => `${k} ${(v / Number(n)).toFixed(1)}`).join(' | ')}`);
process.exit(0);
