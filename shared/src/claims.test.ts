import { describe, expect, it } from 'vitest';
import { tournamentSetFor, wildcardCeiling, wildcardGrant } from './claims';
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
            expect(wildcardGrant(card, rise, 'Secret Rare')?.rarity).toBe('Ultimate Rare');
            expect(wildcardGrant(card, rise, 'Super Rare')?.rarity).toBe('Rare');
            expect(wildcardGrant(card, rise, 'Common')).toBeNull();
        }
    });
    it('counts a Short Print as a Common', () => expect(wildcardGrant(printed('Short Print'), rise, 'Common')?.rarity).toBe('Common'));

    const reach = (prize: Parameters<typeof wildcardCeiling>[2], ...cards: Card[]) => wildcardCeiling(cards, rise, prize);
    it('reaches its own rarity where the set has anything that low', () => {
        expect(reach('wildcard-common', printed('Ultra Rare'), printed('Short Print'))).toBe('Common');
        expect(reach('wildcard-rare', printed('Common'), printed('Secret Rare'))).toBe('Rare');
    });
    it('reaches the lowest rarity of a set that is all foil or all gold', () => {
        expect(reach('wildcard-common', printed('Secret Rare'), printed('Super Rare'))).toBe('Super Rare');
        expect(reach('wildcard-super', printed('Gold Secret Rare'), printed('Gold Rare'))).toBe('Gold Rare');
        expect(wildcardGrant(printed('Gold Rare'), rise, 'Gold Rare')?.rarity).toBe('Gold Rare');
        expect(wildcardGrant(printed('Gold Secret Rare'), rise, 'Gold Rare')).toBeNull();
    });
    it('never gives a Ghost Rare for less than a Starlight', () => expect(wildcardGrant(printed('Ghost Rare'), rise, 'Secret Rare')).toBeNull());
});
