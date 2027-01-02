import { describe, expect, it } from 'vitest';
import type { Card, CardFilesIndex, CardSet } from '@ygo/shared';
import { cardFiles } from '../src/cards/card-files';

const sets = [
    { set_name: 'Legend of Blue Eyes White Dragon', set_code: 'LOB', num_of_cards: 126, tcg_date: '2002-03-08' },
    { set_name: 'Metal Raiders', set_code: 'MRD', num_of_cards: 144, tcg_date: '2002-06-26' },
] as CardSet[];
const card = (id: number, ...names: string[]) => ({
    id, name: `Card ${id}`, card_sets: names.map((set_name) => ({ set_name })), card_images: [{ id, image_url: 'https://elsewhere/x.jpg' }],
}) as unknown as Card;
// (Ids run against age: the older set's cards have the higher ones.)
const cards = [...Array.from({ length: 250 }, (_, i) => card(1000 + i, 'Legend of Blue Eyes White Dragon')), card(1, 'Metal Raiders'), card(2, 'Metal Raiders', 'Legend of Blue Eyes White Dragon')];

describe('card files', () => {
    it('puts every card in one file, the oldest first, and lists each set whole', () => {
        const { files } = cardFiles(sets, cards);
        const index = JSON.parse(files['index.json']!) as CardFilesIndex;
        const ids = (name: string) => (JSON.parse(files[name]!) as Card[]).map((c) => c.id);
        expect(index.chunks.flat().sort()).toEqual(cards.map((c) => c.id).sort());
        expect(index.chunks.at(-1)).toContain(1);
        expect(index.chunks[0]).toContain(2);
        index.chunks.forEach((chunk, n) => expect(ids(`cards-${n}.json`)).toEqual(chunk));
        expect(ids(`set-${index.sets['Metal Raiders']}.json`)).toEqual([1, 2]);
        expect(JSON.parse(files['sets.json']!)).toEqual(sets);
        expect(Object.values(files).join()).not.toContain('elsewhere');
    });

    it('has a new version only when something in it changed, and refuses to write nothing', () => {
        expect(cardFiles(sets, cards).version).toBe(cardFiles(sets, cards).version);
        expect(cardFiles(sets, cards.slice(1)).version).not.toBe(cardFiles(sets, cards).version);
        expect(() => cardFiles(sets, [])).toThrow('sync-cards');
    });
});
