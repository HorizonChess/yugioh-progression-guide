// Deck lab: the collections runs end up with, opened from real sets with the game's own pack rules.
import { existsSync, readFileSync } from 'node:fs';
import { generateBoosterPacks, ruleEraFor, seededRng, timelineSets, type Card, type CardSet, type DuelModeId, type Rng } from '@ygo/shared';

const data = JSON.parse(readFileSync(new URL('./data/cards.json', import.meta.url), 'utf-8')) as { sets: CardSet[]; cards: Card[] };
export const TIMELINE = timelineSets(data.sets);
export const cardById = new Map(data.cards.map((c) => [c.id, c]));
const bySet = new Map<string, Card[]>();
for (const c of data.cards) for (const s of c.card_sets ?? []) {
    const list = bySet.get(s.set_name) ?? [];
    if (!list.includes(c)) list.push(c);
    bySet.set(s.set_name, list);
}
void existsSync;

export interface RunPool { from: number; to: number; mode: DuelModeId; owned: Map<number, number> }

/** What a player owns after opening `packs` packs of every set from `from` to `to`. */
export function openRun(from: number, to: number, packs: number, rng: Rng): RunPool {
    const owned = new Map<number, number>();
    for (let i = from; i <= to; i++) for (const pack of generateBoosterPacks(bySet.get(TIMELINE[i]!.set_name) ?? [], TIMELINE[i]!, packs, rng)) for (const c of pack) owned.set(c.id, (owned.get(c.id) ?? 0) + 1);
    return { from, to, mode: ruleEraFor(TIMELINE[to]!.tcg_date).id, owned };
}

/** A random moment of a random run: most start at the first set, some later; most are in their first dozen sets. */
export function randomRun(rng: Rng): RunPool {
    const last = TIMELINE.length - 1;
    const from = rng() < 0.45 ? 0 : Math.floor(rng() * last);
    const length = rng() < 0.75 ? Math.floor(rng() * 12) : Math.floor(rng() * 45);
    return openRun(from, Math.min(last, from + length), 24, rng);
}
export { seededRng };
