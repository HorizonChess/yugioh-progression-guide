// Deck lab: what the tournament decks (tournaments.ts) teach, written to duel/src/deck/lore.ts: the kinds of decks, with the
// average number of each card, and how widely each card was played. Averages only: no one's deck is kept.
//   npx tsx scripts/deck-lab/lore.ts      (after tournaments.ts and banlists.ts)
import { readFileSync, writeFileSync } from 'node:fs';
import { T, canonOf, profileOf } from '@ygo/duel/deck/profile';
import { roleOf } from '@ygo/duel/deck/plans';
import { lonersIn, poolOf } from '@ygo/duel/deck/builder';
import { loadEngine } from '../../src/duel/engine';
import { TIMELINE, cardById } from './pool';

interface Deck { format: string; date: string; kind: string; seen: number; main: number[]; extra?: number[] }
const engine = await loadEngine();
for (const c of cardById.values()) engine.learn(c.id, c.name);
const decks = readFileSync(new URL('./data/tournaments.jsonl', import.meta.url), 'utf-8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Deck).map((d) => {
    const n = new Map<number, number>();
    for (const c of d.main) { const k = canonOf(engine, c); n.set(k, (n.get(k) ?? 0) + 1); }
    const all = new Map(n);
    for (const c of d.extra ?? []) { const k = canonOf(engine, c); all.set(k, (all.get(k) ?? 0) + 1); }
    return { ...d, n, all };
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
// The company a card keeps: what decks with it run far more often than other decks of those years. One that's always seen with a
// certain few is no use without them, its payoff in the Extra Deck among them; a staple goes with anything, and has none.
const company: string[] = [], SEEN_IN = 4;
for (const c of [...played.keys()].sort((a, b) => a - b)) {
    const have = decks.filter((d) => d.all.has(c));
    if (have.length < SEEN_IN || !profileOf(engine, c)) continue;
    const beside = new Map<number, { k: number; copies: number }>(), near = new Map<number, number>();
    for (const d of have) {
        const y = year(d.date), others = decks.filter((x) => !x.all.has(c) && Math.abs(year(x.date) - y) <= 1);
        for (const [b, n] of d.all) if (b !== c) { const x = beside.get(b) ?? { k: 0, copies: 0 }; x.k++; x.copies += n; beside.set(b, x); if (others.length) near.set(b, (near.get(b) ?? 0) + others.filter((o) => o.all.has(b)).length / others.length); }
    }
    const list = [...beside].map(([b, x]) => ({ b, often: x.k / have.length, more: x.k / have.length - (near.get(b) ?? 0) / x.k, copies: x.copies / x.k })).filter((x) => x.often >= 0.5 && x.more >= 0.35 && profileOf(engine, x.b)).sort((a, b) => b.more - a.more).slice(0, 12);
    if (list.length) company.push(`[${c},[${list.map((x) => `${x.b},${Math.round(x.more * 100)},${Math.round(x.copies * 10) / 10}`).join()}]]`);
}
console.log('company', company.length, 'cards');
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
/** The company a card keeps, by passcode: cards that decks with it run far more often (by how much, 0 to 1) than others of their time, and how many of each. */
export const COMPANY: ReadonlyMap<number, { card: number; more: number; copies: number }[]> = new Map(([${company.join()}] as [number, number[]][]).map(([c, l]) => [c, Array.from({ length: l.length / 3 }, (_, i) => ({ card: l[3 * i]!, more: l[3 * i + 1]! / 100, copies: l[3 * i + 2]! }))]));
/** In each year from ${FIRST}: how many monsters that only stand there (builder.ts, \`lonersIn\`) the decks that placed ran. */
export const LONERS: readonly number[] = ${JSON.stringify(loners)};
/** Kinds of decks, oldest first: how common it was among those that placed (0 to 1), its year, about how many monsters and Traps, and how many of each card. */
export const KINDS: readonly { name: string; good: number; year: number; monsters: number; traps: number; cards: [number, number][] }[] = ([
${rows.join(',\n')},
] as [string, number, number, number, number, number[]][]).map(([name, good, year, monsters, traps, l]) => ({ name, good: good / 100, year, monsters, traps, cards: Array.from({ length: l.length / 2 }, (_, i): [number, number] => [l[2 * i]!, l[2 * i + 1]!]) }));
`);
console.log(`${decks.length} decks, ${kinds.length} kinds, ${cards.length} cards, ${unknown} unknown`);
process.exit(0);
