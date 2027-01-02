import { beforeAll, describe, expect, it } from 'vitest';
import { OcgMessageType as M } from 'ocgcore-wasm';
import { setNetCardRows } from '@ygo/duel/net/data';
import { LOOK_AHEAD } from '@ygo/duel/net/look-ahead';
import { commonSense, shakerPair } from '@ygo/duel/net/sense';

const BIRD = 1, KNIGHT = 2, TOMATO = 3, WALL = 4, RUSH = 5, FISSURE = 6, ROCK = 7, FISH = 8, SHAKER = 60866277;
const row = (type: number, atk = 0, def = 0, attribute = 1) => ({ alias: 0, setcode: '0', type, atk, def, level: 4, race: '1', attribute, name: '', strs: [] });
const mon = (code: number, atk: number, def: number, over: object = {}) => ({ uid: `u${code}${atk}`, code, atk, def, faceUp: true, defense: false, ...over });
const WALL_UP = mon(WALL, 500, 1800, { defense: true }), HIDDEN = { uid: 'x', code: 0, faceUp: false, defense: true };
const at = (kind: string, sequence: number, controller = 0) => ({ kind, ptr: { controller, location: 4, sequence } });
const rate = (type: number, options: object[], mine: unknown[], theirs: unknown[], over: { hand?: unknown[]; spells?: unknown[]; attacker?: object } = {}) => [...commonSense(new Float32Array(options.map((_, i) => options.length - i)), options as never, { type } as never,
    { view: () => ({ me: { monsters: mine, hand: over.hand ?? [], spells: over.spells ?? [] }, opp: { monsters: theirs } }), engine: { readScript: (n: string) => (n === `c${RUSH}.lua` ? 'EFFECT_UPDATE_ATTACK' : n === `c${TOMATO}.lua` ? 'EVENT_BATTLE_DESTROYED' : 'Duel.Destroy') } } as never, 0, { attacker: (over.attacker ?? null) as never })];

/** The first, the net's favourite, now just under the second. */
const UNDER = [expect.closeTo(0.3, 5), 1];

describe("a bot's common sense", () => {
    beforeAll(() => setNetCardRows({ [BIRD]: row(0x11, 1550, 1200), [KNIGHT]: row(0x11, 1650, 1300), [TOMATO]: row(0x21, 1400, 1100), [WALL]: row(0x11, 500, 1800), [RUSH]: row(0x10002), [FISSURE]: row(2), [ROCK]: row(0x21, 1900, 1200), [FISH]: row(0x11, 1800, 800, 2), [SHAKER]: row(4) }));
    const attack = [at('attack', 0), { kind: 'to_ep', ptr: null }], bird = mon(BIRD, 1550, 1200);

    it("doesn't run a plain monster into what it can see will hold", () => {
        expect(rate(M.SELECT_BATTLECMD, attack, [bird], [WALL_UP])).toEqual(UNDER);
        expect(rate(M.SELECT_BATTLECMD, attack, [bird], [mon(KNIGHT, 1650, 1300)])).toEqual(UNDER);
    });
    it('still attacks what it can beat, may take along, or has never seen', () => {
        for (const t of [[mon(KNIGHT, 1500, 1300)], [mon(KNIGHT, 1550, 1300)], [HIDDEN], [WALL_UP, HIDDEN], []]) expect(rate(M.SELECT_BATTLECMD, attack, [bird], t)).toEqual([2, 1]);
        expect(rate(M.SELECT_CARD, [at('pick', 0, 1), at('pick', 1, 1)], [bird], [WALL_UP, HIDDEN], { attacker: at('', 0).ptr })).toEqual(UNDER);
    });
    it('leaves it to the net when an effect could make it worth it', () => {
        expect(rate(M.SELECT_BATTLECMD, attack, [mon(TOMATO, 1400, 1100)], [WALL_UP])).toEqual([2, 1]);
        expect(rate(M.SELECT_BATTLECMD, attack, [bird], [WALL_UP], { hand: [{ code: RUSH }] })).toEqual([2, 1]);
        expect(rate(M.SELECT_BATTLECMD, attack, [bird], [WALL_UP], { hand: [{ code: FISSURE }] })).toEqual(UNDER);
    });
    it('asks the same of a monster whose effect has nothing to do with battle', () => {
        expect(rate(M.SELECT_BATTLECMD, attack, [mon(ROCK, 1700, 1200)], [WALL_UP])).toEqual(UNDER);
    });
    it("isn't a ban: the look-ahead still tries the move, and with nothing else to do it's made", () => {
        const [bad, good] = rate(M.SELECT_BATTLECMD, attack, [bird], [WALL_UP]);
        expect(bad! - good!).toBeGreaterThan(Math.log(LOOK_AHEAD.minOdds));
        expect(rate(M.SELECT_BATTLECMD, [at('attack', 0)], [bird], [WALL_UP])).toEqual([1]);
    });
    it("keeps Earthshaker for when the rival's better pick still costs the rival more", () => {
        const chain = [{ kind: 'chain', ptr: { controller: 0, location: 8, sequence: 0, code: SHAKER } }, { kind: 'pass', ptr: null }], gumo = mon(BIRD, 2200, 100), fish = mon(FISH, 1800, 800), rock = mon(KNIGHT, 1650, 1300);
        expect(rate(M.SELECT_CHAIN, chain, [gumo, gumo], [fish])).toEqual(UNDER);
        expect(rate(M.SELECT_CHAIN, chain, [], [fish, rock])).toEqual([2, 1]);
        const duel = (mine: unknown[], theirs: unknown[]) => ({ view: () => ({ me: { monsters: mine }, opp: { monsters: theirs } }) }) as never;
        expect(shakerPair(duel([gumo], [fish]), 0)!.worth).toBeLessThan(0);
        expect(shakerPair(duel([], [fish, rock]), 0)!.pair.sort()).toEqual([1, 2]);
    });
    it('Tributes the weaker of two plain monsters, whatever makes the other stronger', () => {
        const pick = [at('pick', 0), at('pick', 1)], sword = mon(KNIGHT, 1950, 1300);
        expect(rate(M.SELECT_TRIBUTE, pick, [sword, bird], [])).toEqual(UNDER);
        expect(rate(M.SELECT_TRIBUTE, pick, [sword, mon(TOMATO, 1400, 1100)], [])).toEqual([2, 1]);
    });
});
