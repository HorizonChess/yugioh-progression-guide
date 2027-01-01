// Deck lab: the real TCG banlists, from Format Library's public API, one request at a time.
//   npx tsx scripts/deck-lab/banlists.ts      → data/banlists.json (git-ignored); run again to carry on where it stopped
//   { formats: { format: list }, lists: { list: { date, forbidden, limited, semiLimited } } }, cards by passcode
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

type Entry = { date: string; card: { name: string; artworkId: string } };
type List = { date: string; forbidden: number[]; limited: number[]; semiLimited: number[] };
const API = 'https://formatlibrary.com/api', OUT = new URL('./data/banlists.json', import.meta.url);
const get = async (path: string): Promise<unknown> => {
    const r = await fetch(API + path, { headers: { 'User-Agent': 'deck-research/1.0' }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.json();
};
const formats = ((await get('/formats')) as { name: string; category: string; banlist: string | null }[]).filter((f) => f.category === 'TCG' && f.banlist);
const lists: Record<string, List> = existsSync(OUT) ? (JSON.parse(readFileSync(OUT, 'utf-8')) as { lists: Record<string, List> }).lists : {};
const names = [...new Set(formats.map((f) => f.banlist!))];
const save = () => writeFileSync(OUT, JSON.stringify({ formats: Object.fromEntries(formats.map((f) => [f.name, f.banlist!])), lists }));
for (const [i, name] of names.entries()) {
    if (lists[name]) continue;
    const t = Date.now(), l = (await get(`/banlists/${encodeURIComponent(name)}`)) as Record<'forbidden' | 'limited' | 'semiLimited', Entry[] | undefined>;
    const ids = (x?: Entry[]) => (x ?? []).map((e) => Number(e.card.artworkId));
    const date = [...(l.forbidden ?? []), ...(l.limited ?? []), ...(l.semiLimited ?? [])][0]?.date ?? '';
    lists[name] = { date, forbidden: ids(l.forbidden), limited: ids(l.limited), semiLimited: ids(l.semiLimited) };
    save();
    console.log(`${i + 1}/${names.length} ${name} (${date}): ${lists[name].forbidden.length} forbidden, ${lists[name].limited.length} limited, ${lists[name].semiLimited.length} semi, ${Date.now() - t} ms`);
    await new Promise((r) => setTimeout(r, 400));
}
save();
console.log('done');
process.exit(0);
