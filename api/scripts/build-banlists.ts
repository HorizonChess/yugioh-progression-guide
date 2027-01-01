// Writes shared/src/duel/banlists.json: every TCG banlist of the game's timeline, as copies allowed per card.
//   npx tsx scripts/build-banlists.ts      (from api/, after scripts/deck-lab/banlists.ts)
import { readFileSync, writeFileSync } from 'node:fs';
import { CUTOFF_DATE, canonicalCardId, type Card } from '@ygo/shared';

interface List { date: string; forbidden: number[]; limited: number[]; semiLimited: number[] }
const { lists } = JSON.parse(readFileSync(new URL('./deck-lab/data/banlists.json', import.meta.url), 'utf-8')) as { lists: Record<string, List> };
const { cards } = JSON.parse(readFileSync(new URL('./deck-lab/data/cards.json', import.meta.url), 'utf-8')) as { cards: Card[] };
const idOf = new Map<number, number>();
for (const c of cards) for (const id of [c.id, ...(c.card_images ?? []).map((i) => i.id)]) idOf.set(id, canonicalCardId(c.id));

const byDate = new Map<string, List>();
for (const l of Object.values(lists)) if (l.date && l.date < CUTOFF_DATE) byDate.set(l.date, l);
const dates = [...byDate.keys()].sort(), allowed = new Map<number, string[]>(), unknown = new Set<number>();
dates.forEach((date, i) => {
    const l = byDate.get(date)!;
    // Forbidden cards stay playable here, as a single copy: only a ban won as a prize takes a card out.
    for (const [ids, n] of [[l.semiLimited, '2'], [l.limited, '1'], [l.forbidden, '1']] as const) for (const raw of ids) {
        const id = idOf.get(raw) ?? canonicalCardId(raw);
        if (!idOf.has(raw)) unknown.add(raw);
        const row = allowed.get(id) ?? Array<string>(dates.length).fill('3');
        row[i] = n;
        allowed.set(id, row);
    }
});
const rows = [...allowed].sort(([a], [b]) => a - b).map(([id, row]) => `  "${id}": "${row.join('')}"`);
writeFileSync(new URL('../../shared/src/duel/banlists.json', import.meta.url), `{\n "dates": ${JSON.stringify(dates)},\n "copies": {\n${rows.join(',\n')}\n }\n}\n`);
console.log(`${dates.length} lists, ${dates[0]} to ${dates.at(-1)}; ${allowed.size} cards; not in the card data: ${[...unknown].join(', ') || 'none'}`);
