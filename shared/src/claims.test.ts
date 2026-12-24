import { describe, expect, it } from 'vitest';
import { tournamentSetFor, wildcardGrant } from './claims';
import type { Card, CardSet } from './types';

const set = (set_name: string, tcg_date: string): CardSet => ({ set_name, set_code: 'XX', num_of_cards: 60, tcg_date });
const printed = (...rarities: string[]) => ({ id: 1, card_sets: rarities.map((set_rarity) => ({ set_name: 'Rise', set_code: 'XX-EN001', set_rarity, set_rarity_code: '', set_price: '0' })) }) as unknown as Card;

describe('tournamentSetFor', () => {
    const POOL = [set('First Season', '2002-09-01'), set('Second Season', '2002-10-01'), set('OTS 4', '2017-05-01')];
    it('opens the latest tournament set out before the won set', () => {
        expect(tournamentSetFor(POOL, '2003-01-01')?.set_name).toBe('Second Season');
    });
    it('opens the first one for the sets older than any, never one from years later', () => {
        expect(tournamentSetFor(POOL, '2002-03-08')?.set_name).toBe('First Season');
    });
    it('has nothing to open from an empty pool', () => expect(tournamentSetFor([], '2002-03-08')).toBeUndefined());
});

describe('wildcardGrant', () => {
    const rise = set('Rise', '2004-10-01');
    it('grants the rarest printing the wildcard covers, whatever order they are listed in', () => {
        for (const card of [printed('Rare', 'Ultimate Rare'), printed('Ultimate Rare', 'Rare')]) {
            expect(wildcardGrant(card, rise, 'wildcard-ultimate-secret')?.rarity).toBe('Ultimate Rare');
            expect(wildcardGrant(card, rise, 'wildcard-super')?.rarity).toBe('Rare');
            expect(wildcardGrant(card, rise, 'wildcard-common')).toBeNull();
        }
    });
    it('counts a Short Print as a Common', () => expect(wildcardGrant(printed('Short Print'), rise, 'wildcard-common')?.rarity).toBe('Common'));
});
