import { compareRarity, isRarityAtOrBelow, wildcardRarityFloor, type PrizeId } from './rewards';
import type { Card, CardSet } from './types';

/*
 * What a reward choice grants, decided the same way by the server and by guest
 * play in the browser.
 */

export const REWARD_PACKS = 3;

export interface Grant {
    setCode: string;
    rarity: string;
}

const SHORT_PRINTS = new Set(['Short Print', 'Super Short Print', 'SP']);

/** The rarities `card` was printed at in `set` (a Short Print is a Common). */
const raritiesIn = (card: Card, set: CardSet) =>
    (card.card_sets ?? []).filter((p) => p.set_name === set.set_name).map((p) => (SHORT_PRINTS.has(p.set_rarity) ? 'Common' : p.set_rarity));

/**
 * The rarest a wildcard reaches in `set`, given the set's cards: its own rarity, or, in a set that has
 * nothing that low (all foil, all gold), the lowest the set has. So no wildcard is ever worth nothing.
 */
export function wildcardCeiling(cards: readonly Card[], set: CardSet, prizeId: PrizeId): string {
    const own = wildcardRarityFloor(prizeId);
    let lowest: string | null = null;
    for (const card of cards) for (const rarity of raritiesIn(card, set)) {
        if (isRarityAtOrBelow(rarity, own)) return own;
        if (isRarityAtOrBelow(rarity, rarity) && (lowest === null || compareRarity(rarity, lowest) < 0)) lowest = rarity;
    }
    return lowest ?? own;
}

/** A wildcard grants a card from the won set, at or below `ceiling` (`wildcardCeiling`): the rarest such printing, when it has several. */
export function wildcardGrant(card: Card, set: CardSet, ceiling: string): Grant | null {
    const [rarity] = raritiesIn(card, set).filter((r) => isRarityAtOrBelow(r, ceiling)).sort((a, b) => compareRarity(b, a));
    return rarity ? { setCode: set.set_code, rarity } : null;
}

/** A starlight grants any card printed up to and including the won set, keyed by its earliest such printing. */
export function starlightGrant(card: Card, anchorDate: string, setDates: ReadonlyMap<string, string>): Grant | null {
    let best: { date: string; code: string } | null = null;
    for (const p of card.card_sets ?? []) {
        const date = setDates.get(p.set_name);
        if (date !== undefined && date <= anchorDate && (!best || date < best.date)) best = { date, code: p.set_code };
    }
    return best ? { setCode: best.code, rarity: 'Starlight Rare' } : null;
}

/** Tournament packs come from the latest tournament set released before the won set (for the sets before any, the first one). */
export function tournamentSetFor(pool: readonly CardSet[], anchorDate: string): CardSet | undefined {
    return pool.filter((s) => s.tcg_date < anchorDate).at(-1) ?? pool[0];
}
