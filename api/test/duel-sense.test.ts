import { beforeAll, describe, expect, it } from 'vitest';
import { OcgMessageType as M } from 'ocgcore-wasm';
import { setNetCardRows } from '@ygo/duel/net/data';
import { commonSense } from '@ygo/duel/net/sense';

const BIRD = 1, KNIGHT = 2, TOMATO = 3, WALL = 4, RUSH = 5, FISSURE = 6, NO = -Infinity;
const row = (type: number, atk = 0, def = 0) => ({ alias: 0, setcode: '0', type, atk, def, level: 4, race: '1', attribute: 1, name: '', strs: [] });
const mon = (code: number, atk: number, def: number, over: object = {}) => ({ uid: `u${code}${atk}`, code, atk, def, faceUp: true, defense: false, ...over });
const WALL_UP = mon(WALL, 500, 1800, { defense: true }), HIDDEN = { uid: 'x', code: 0, faceUp: false, defense: true };
const at = (kind: string, sequence: number, controller = 0) => ({ kind, ptr: { controller, location: 4, sequence } });
const rate = (type: number, options: object[], mine: unknown[], theirs: unknown[], over: { hand?: unknown[]; spells?: unknown[]; attacker?: object } = {}) => [...commonSense(new Float32Array(options.map((_, i) => i + 1)), options as never, { type } as never,
    { view: () => ({ me: { monsters: mine, hand: over.hand ?? [], spells: over.spells ?? [] }, opp: { monsters: theirs } }), engine: { readScript: (n: string) => (n === `c${RUSH}.lua` ? 'EFFECT_UPDATE_ATTACK' : 'Duel.Destroy') } } as never, 0, { attacker: (over.attacker ?? null) as never })];

describe("a bot's common sense", () => {
    beforeAll(() => setNetCardRows({ [BIRD]: row(0x11, 1550, 1200), [KNIGHT]: row(0x11, 1650, 1300), [TOMATO]: row(0x21, 1400, 1100), [WALL]: row(0x11, 500, 1800), [RUSH]: row(0x10002), [FISSURE]: row(2) }));
    const attack = [at('attack', 0), { kind: 'to_ep', ptr: null }], bird = mon(BIRD, 1550, 1200);

    it("doesn't run a plain monster into what it can see will hold", () => {
        expect(rate(M.SELECT_BATTLECMD, attack, [bird], [WALL_UP])).toEqual([NO, 2]);
        expect(rate(M.SELECT_BATTLECMD, attack, [bird], [mon(KNIGHT, 1650, 1300)])).toEqual([NO, 2]);
    });
    it('still attacks what it can beat, may take along, or has never seen', () => {
        for (const t of [[mon(KNIGHT, 1500, 1300)], [mon(KNIGHT, 1550, 1300)], [HIDDEN], [WALL_UP, HIDDEN], []]) expect(rate(M.SELECT_BATTLECMD, attack, [bird], t)).toEqual([1, 2]);
        expect(rate(M.SELECT_CARD, [at('pick', 0, 1), at('pick', 1, 1)], [bird], [WALL_UP, HIDDEN], { attacker: at('', 0).ptr })).toEqual([NO, 2]);
    });
    it('leaves it to the net when an effect could make it worth it', () => {
        expect(rate(M.SELECT_BATTLECMD, attack, [mon(TOMATO, 1400, 1100)], [WALL_UP])).toEqual([1, 2]);
        expect(rate(M.SELECT_BATTLECMD, attack, [bird], [WALL_UP], { hand: [{ code: RUSH }] })).toEqual([1, 2]);
        expect(rate(M.SELECT_BATTLECMD, attack, [bird], [WALL_UP], { hand: [{ code: FISSURE }] })).toEqual([NO, 2]);
    });
    it('Tributes the weaker of two plain monsters, whatever makes the other stronger', () => {
        const pick = [at('pick', 0), at('pick', 1)], sword = mon(KNIGHT, 1950, 1300);
        expect(rate(M.SELECT_TRIBUTE, pick, [sword, bird], [])).toEqual([NO, 2]);
        expect(rate(M.SELECT_TRIBUTE, pick, [sword, mon(TOMATO, 1400, 1100)], [])).toEqual([1, 2]);
    });
});
