// Deck lab: how people really built decks: placed tournament decks of every TCG format up to the game's newest set, from
// Format Library's public API (formatlibrary.com), a few of each kind. One request at a time, with a pause between them.
// Keeps the cards, the kind of deck, the format and the placement; no names or ids of players. Goes on where it stopped.
//   npx tsx scripts/deck-lab/tournaments.ts [kinds per format=12] [decks per kind=2]     → data/tournaments.jsonl (git-ignored)
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { TIMELINE } from './pool';

const [kinds = '12', each = '2'] = process.argv.slice(2);
const API = 'https://formatlibrary.com/api', OUT = new URL('./data/tournaments.jsonl', import.meta.url);
const ids = JSON.parse(readFileSync(new URL('../../../shared/src/card-ids.json', import.meta.url), 'utf-8')) as Record<string, number>;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function get<T>(path: string): Promise<T | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
        await pause(300 + 3000 * attempt);
        try {
            const res = await fetch(API + path, { headers: { 'User-Agent': 'deck-research/1.0' }, signal: AbortSignal.timeout(20_000) });
            if (res.ok) return (await res.json()) as T;
        } catch { /* again */ }
    }
    return null;
}
interface Format { name: string; date: string; category: string }
interface Listed { id: number; deckTypeName: string; placement: number | null }
const cutoff = TIMELINE.at(-1)!.tcg_date!;
const done = new Set(existsSync(OUT) ? readFileSync(OUT, 'utf-8').split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { format: string }).format) : []);
const formats = (await get<Format[]>('/formats'))!.filter((f) => f.category === 'TCG' && f.date && f.date <= cutoff).sort((a, b) => a.date.localeCompare(b.date));
let total = 0;
for (const [i, f] of formats.entries()) {
    if (done.has(f.name)) continue;
    const byKind = new Map<string, Listed[]>();
    for (let page = 1; page <= 4; page++) {
        const list = (await get<Listed[]>(`/decks?page=${page}&limit=100&filter=formatName:eq:${encodeURIComponent(f.name)},origin:eq:event`)) ?? [];
        for (const d of list) if (d.deckTypeName) byKind.set(d.deckTypeName, [...(byKind.get(d.deckTypeName) ?? []), d]);
        if (list.length < 100) break;
    }
    const lines: string[] = [];
    for (const [kind, list] of [...byKind].sort((a, b) => b[1].length - a[1].length).slice(0, Number(kinds))) {
        for (const d of list.sort((a, b) => (a.placement ?? 99) - (b.placement ?? 99)).slice(0, Number(each))) {
            const full = await get<{ ydk: string; category?: string }>(`/decks/${d.id}`);
            if (!full?.ydk) continue;
            const part = (tag: string) => (full.ydk.split(tag)[1] ?? '').split(/[#!]/)[0]!.split(/\s+/).map(Number).filter((n) => n > 0).map((n) => ids[n] ?? n);
            const main = part('#main');
            if (main.length >= 40) lines.push(JSON.stringify({ format: f.name, date: f.date, kind, category: full.category ?? '', placement: d.placement, seen: list.length, main, extra: part('#extra') }));
        }
    }
    if (lines.length) appendFileSync(OUT, lines.join('\n') + '\n');
    total += lines.length;
    console.log(`${i + 1}/${formats.length} ${f.date} ${f.name}: ${lines.length} decks (${total})`);
}
console.log('done');
process.exit(0);
