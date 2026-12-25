import { describe, expect, it } from 'vitest';
import { skipCancelled } from '@ygo/duel/net/cancelled';

const DECREE = 51452091, ORDER = 61740673, SPELL = 5, TRAP = 6;
const type = (code: number) => (code === SPELL ? 2 : code === TRAP ? 4 : 1);
const at = (kind: string, code: number, location: number) => ({ kind, ptr: { code, location } });
const options = [at('activate', SPELL, 2), at('chain', TRAP, 8), at('sset', TRAP, 2), at('activate', TRAP, 16), at('activate', 7, 4), { kind: 'pass', ptr: null }];
const ratings = new Float32Array([1, 2, 3, 4, 5, 6]), NO = -Infinity;
const table = (code: number, over: object = {}, chain: { code: number }[] = []) => ({ me: { spells: [null] }, opp: { spells: [null, { code, faceUp: true, ...over }] }, chain });
const rate = (view: ReturnType<typeof table>, o = options) => [...skipCancelled(ratings.slice(0, o.length), o, view, type)];

describe('a bot and cards that would be cancelled', () => {
    it('uses no Traps under Royal Decree, no Spells under Imperial Order, and may still Set them', () => {
        expect(rate(table(DECREE))).toEqual([1, NO, 3, 4, 5, 6]);
        expect(rate(table(ORDER))).toEqual([NO, 2, 3, 4, 5, 6]);
    });
    it('is not put off by one lying face-down, itself negated, or only being activated', () => {
        for (const v of [table(DECREE, { faceUp: false }), table(DECREE, { negated: true }), table(DECREE, {}, [{ code: DECREE }]), table(1)]) expect(rate(v)).toEqual([1, 2, 3, 4, 5, 6]);
    });
    it('still answers when there is nothing else', () => {
        expect(rate(table(DECREE), [options[1]!])).toEqual([1]);
    });
});
