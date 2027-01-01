// Deck lab: what the tournament decks (tournaments.ts) teach, written to duel/src/deck/lore.ts: the kinds of decks, with the
// average number of each card, and how widely each card was played. Averages only: no one's deck is kept.
//   npx tsx scripts/deck-lab/lore.ts      (after tournaments.ts and banlists.ts)
import { readFileSync, writeFileSync } from 'node:fs';
import { T, canonOf, profileOf } from '@ygo/duel/deck/profile';
import { roleOf } from '@ygo/duel/deck/plans';
import { lonersIn, poolOf } from '@ygo/duel/deck/builder';
import { loadEngine } from '../../src/duel/engine';
import { TIMELINE, cardById } from './pool';

interface Deck { format: string; date: string; kind: string; seen: number; main: number[] }
const engine = await loadEngine();
for (const c of cardById.values()) engine.learn(c.id, c.name);
const decks = readFileSync(new URL('./data/tournaments.jsonl', import.meta.url), 'utf-8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Deck).map((d) => {
    const n = new Map<number, number>();
    for (const c of d.main) { const k = canonOf(engine, c); n.set(k, (n.get(k) ?? 0) + 1); }
    return { ...d, n };
});
const mean = (list: { n: Map<number, number> }[]) => { const m = new Map<number, number>(); for (const d of list) for (const [c, k] of d.n) m.set(c, (m.get(c) ?? 0) + k / list.length); return m; };
const alike = (a: Map<number, number>, b: Map<number, number>) => { let s = 0, t = 0; for (const [c, k] of a) s += Math.min(k, b.get(c) ?? 0); for (const k of b.values()) t += k; return s / t; };

// A kind of deck changes over the years: decks of one name go together while they're alike.
const groups: { kind: string; date: string; list: typeof decks }[] = [];
for (const d of decks.sort((a, b) => a.date.localeCompare(b.date))) {
    const g = groups.filter((x) => x.kind === d.kind).map((x) => ({ x, s: alike(mean(x.list), d.n) })).sort((a, b) => b.s - a.s)[0];
    if (g && g.s >= 0.5) g.x.list.push(d); else groups.push({ kind: d.kind, date: d.date, list: [d] });
}
// How common it was among the decks that placed, where it was most common: a fifth of a format is as good as it gets.
const all = new Map<string, Map<string, number>>();
for (const d of decks) all.set(d.format, (all.get(d.format) ?? new Map<string, number>()).set(d.kind, d.seen));
const common = (g: (typeof groups)[number]) => Math.max(...g.list.map((d) => { const f = all.get(d.format)!; return d.seen / [...f.values()].reduce((a, b) => a + b, 0); }));
const kinds = groups.map((g) => ({ name: g.kind, date: g.date, good: Math.min(1, common(g) / 0.2), n: new Map([...mean(g.list)].filter(([, k]) => k >= 0.5)) }));
// The year a card came out, and a kind of deck's own: what belongs to which time.
const year = (s: string) => Math.round((1970 + Date.parse(s) / (365.25 * 86400_000)) * 10) / 10, since = new Map<number, number>();
const out = new Map(TIMELINE.map((s) => [s.set_name, year(s.tcg_date!)]));
for (const c of cardById.values()) for (const s of c.card_sets ?? []) { const k = canonOf(engine, c.id); since.set(k, Math.min(since.get(k) ?? 9999, out.get(s.set_name) ?? 9999)); }
// What a card tells about a deck: one that's in every deck says nothing of its kind.
const holds = new Map<number, number>();
for (const k of kinds) for (const c of k.n.keys()) holds.set(c, (holds.get(c) ?? 0) + 1);
const FIRST = 2002, YEARS = 16, times = new Map<number, number[]>();
const real = JSON.parse(readFileSync(new URL('./data/banlists.json', import.meta.url), 'utf-8')) as { formats: Record<string, string>; lists: Record<string, { forbidden: number[] }> };
const banned = new Map(Object.entries(real.formats).map(([f, l]) => [f, new Set(real.lists[l]!.forbidden.map((c) => canonOf(engine, c)))]));
const formats = new Map<string, typeof decks>(), played = new Map<number, number>();
for (const d of decks) formats.set(d.format, [...(formats.get(d.format) ?? []), d]);
for (const c of new Set(decks.flatMap((d) => [...d.n.keys()]))) {
    const rows = [...formats].filter(([, l]) => l.length >= 6).map(([f, l]) => ({ at: year(l[0]!.date), legal: !banned.get(f)?.has(c), share: l.filter((d) => d.n.has(c)).length / l.length }));
    const best = (list: typeof rows, most: number) => { const s = list.map((r) => r.share).sort((a, b) => b - a).slice(0, most); return s.length ? s.reduce((a, b) => a + b, 0) / most : 0; };
    played.set(c, best(rows, 3));
    // Year by year: how widely it was played around then. A card that couldn't be played keeps what it had while it could; one that could and wasn't has grown old.
    times.set(c, Array.from({ length: YEARS }, (_, i) => {
        const y = FIRST + i + 0.5, near = rows.filter((r) => r.at > y - 1.6 && r.at < y + 1.1), legal = near.filter((r) => r.legal && r.at >= (since.get(c) ?? 0));
        if (legal.length) return best(legal, Math.min(2, legal.length));
        const last = rows.filter((r) => r.legal && r.at <= y).at(-1), before = last ? rows.filter((r) => r.legal && r.at <= last.at && r.at > last.at - 2) : rows.filter((r) => r.legal);
        return best(before, Math.max(1, Math.min(2, before.length)));
    }));
}
const roles: string[] = [], cards: string[] = [];
let unknown = 0;
for (const [c, share] of [...played].sort((a, b) => a[0] - b[0])) {
    const p = profileOf(engine, c);
    if (!p) { unknown++; for (const k of kinds) k.n.delete(c); continue; }
    const role = roleOf(p);
    if (!roles.includes(role)) roles.push(role);
    cards.push(`[${c},${Math.round(share * 100)},${Math.round(100 * Math.max(0.1, Math.log(kinds.length / (holds.get(c) ?? 1)) / Math.log(kinds.length)))},${roles.indexOf(role)},${since.get(c) ?? 9999},"${times.get(c)!.map((x) => Math.round(x * 35).toString(36)).join('')}"]`);
}
// Monsters that only stand there: how many the decks of each year got away with. (Years with few decks go by their neighbours.)
const standing = decks.map((d) => { const pool = poolOf(engine, d.n, undefined, { year: Number(d.date.slice(0, 4)) }), n = Uint8Array.from(pool.cards, (p) => d.n.get(p.code) ?? 0); return { at: year(d.date), k: lonersIn(pool, [...n.keys()], n) }; });
const loners = Array.from({ length: YEARS }, (_, i) => { const y = FIRST + i + 0.5; let w = 1; for (;; w++) { const near = standing.filter((s) => Math.abs(s.at - y) <= w); if (near.length >= 20 || w > 15) return Math.round((10 * near.reduce((a, s) => a + s.k, 0)) / Math.max(1, near.length)) / 10; } });
console.log('standing', loners.join(' '));
const count = (n: Map<number, number>, type: number) => Math.round([...n].reduce((s, [c, k]) => s + (profileOf(engine, c)!.type & type ? k : 0), 0));
const rows = kinds.map((k) => `[${JSON.stringify(k.name)},${Math.round(k.good * 100)},${year(k.date)},${count(k.n, T.MONSTER)},${count(k.n, T.TRAP)},[${[...k.n].map(([c, x]) => `${c},${Math.round(x * 10) / 10}`).join()}]]`);
writeFileSync(new URL('../../../duel/src/deck/lore.ts', import.meta.url), `// Written by api/scripts/deck-lab/lore.ts from ${decks.length} placed tournament decks (Format Library): averages, no one's deck.

/** What cards do in a deck (plans.ts, \`roleOf\`). */
export const ROLES: readonly string[] = ${JSON.stringify(roles)};
/** By passcode: how widely it was played; how much it tells about the kind of deck it's in; its role; the year it came out; how widely it was played in each year from ${FIRST} (a digit each, to 35). */
export const CARDS: ReadonlyMap<number, { played: number; tells: number; role: number; since: number; times: string }> = new Map(([${cards.join()}] as [number, number, number, number, number, string][]).map(([c, p, t, role, since, times]) => [c, { played: p / 100, tells: t / 100, role, since, times }]));
/** In each year from ${FIRST}: how many monsters that only stand there (builder.ts, \`lonersIn\`) the decks that placed ran. */
export const LONERS: readonly number[] = ${JSON.stringify(loners)};
/** Kinds of decks, oldest first: how common it was among those that placed (0 to 1), its year, about how many monsters and Traps, and how many of each card. */
export const KINDS: readonly { name: string; good: number; year: number; monsters: number; traps: number; cards: [number, number][] }[] = ([
${rows.join(',\n')},
] as [string, number, number, number, number, number[]][]).map(([name, good, year, monsters, traps, l]) => ({ name, good: good / 100, year, monsters, traps, cards: Array.from({ length: l.length / 2 }, (_, i): [number, number] => [l[2 * i]!, l[2 * i + 1]!]) }));
`);
console.log(`${decks.length} decks, ${kinds.length} kinds, ${cards.length} cards, ${unknown} unknown`);
process.exit(0);
