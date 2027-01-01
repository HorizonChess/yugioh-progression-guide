import data from './banlists.json';
import { canonicalCardId } from '../card-ids';

/*
 * The real TCG banlists, each in force from its date: a run plays by the one of the set it's at.
 *
 * Limited is one copy and Semi-Limited two. Forbidden is one copy too: here only a ban won as a prize
 * (`bannedCardIds`) takes a card out for good. `api/scripts/build-banlists.ts` writes the data.
 */
const DATES: readonly string[] = data.dates;
const ROWS = Object.entries(data.copies as Record<string, string>).map(([id, row]) => [Number(id), row] as const);
const made = new Map<number, ReadonlyMap<number, number>>();
const NONE: ReadonlyMap<number, number> = new Map();

/** The date of the banlist in force at `date` (a set's release date), or null before the first. */
export function banlistAt(date: string | null | undefined): string | null {
    return date ? DATES.filter((d) => d <= date).at(-1) ?? null : null;
}

/** The cards held to fewer than three copies at `date`, and how many each may have. */
export function copyLimitsAt(date: string | null | undefined): ReadonlyMap<number, number> {
    const i = DATES.indexOf(banlistAt(date) ?? '');
    if (i < 0) return NONE;
    let limits = made.get(i);
    if (!limits) made.set(i, (limits = new Map(ROWS.filter(([, row]) => row[i] !== '3').map(([id, row]) => [id, Number(row[i])]))));
    return limits;
}

/** How many copies of a card a deck may have, main, extra and side together. */
export const copiesAllowed = (limits: ReadonlyMap<number, number>, id: number): number => limits.get(canonicalCardId(id)) ?? 3;
