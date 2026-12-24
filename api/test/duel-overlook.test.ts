import { describe, expect, it } from 'vitest';
import { overlook } from '@ygo/duel/net/overlook';

/** 5 is a Spell, 6 a Trap, anything else a monster. */
const type = (code: number) => (code === 5 ? 2 : code === 6 ? 4 : 1);
const hand = (kind: string, code: number) => ({ kind, ptr: { code, location: 2 } });
const options = [hand('activate', 5), hand('sset', 5), hand('sset', 6), hand('summon', 7), hand('activate', 7), { kind: 'to_ep', ptr: null }];
const ratings = new Float32Array([1, 2, 3, 4, 5, 6]);

describe('what an easier bot overlooks', () => {
    it('misses a Spell or Trap for the whole turn, about as often as asked', () => {
        let missed = 0;
        for (let turn = 0; turn < 4000; turn++) {
            const r = overlook(ratings, options, 0.3, 99, turn, type);
            expect(overlook(ratings, options, 0.3, 99, turn, type)).toEqual(r);
            // (Not seen at all: it doesn't Set the card it doesn't think of activating.)
            expect(r[0] === -Infinity).toBe(r[1] === -Infinity);
            if (r[0] === -Infinity) missed++;
        }
        expect(missed / 4000).toBeCloseTo(0.3, 1);
    });

    it('always sees its monsters, their effects and the other moves', () => {
        expect([...overlook(ratings, options, 1, 1, 1, type)]).toEqual([-Infinity, -Infinity, -Infinity, 4, 5, 6]);
    });

    it('always sees a card lying face-up, and what an effect may pick', () => {
        const seen = [{ kind: 'activate', ptr: { code: 5, location: 8, position: 1 } }, { kind: 'pick', ptr: { code: 6, location: 2 } }, { kind: 'to_ep', ptr: null }];
        expect(overlook(ratings.slice(0, 3), seen, 1, 1, 1, type)).toEqual(ratings.slice(0, 3));
    });

    it('answers when every move is one it would overlook, and changes nothing for a bot that sees everything', () => {
        expect(overlook(ratings.slice(0, 2), options.slice(0, 2), 1, 1, 1, type)).toEqual(ratings.slice(0, 2));
        expect(overlook(ratings, options, 0, 1, 1, type)).toBe(ratings);
    });
});
