import { readFileSync } from 'node:fs';
import path from 'node:path';
import { OcgMessageType as M, type OcgMessage } from 'ocgcore-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { duelistById, duelistDeck } from '@ygo/shared';
import { heuristicAnswer } from '@ygo/duel/bot';
import { beliefOf, guessScript, rng } from '@ygo/duel/bot-belief';
import type { Engine } from '@ygo/duel/engine';
import { loadNetData, useNetData } from '@ygo/duel/net/data';
import { netAnswers, newMemory, observe } from '@ygo/duel/net/obs';
import { DUEL_RULES, DuelSession, type DuelSetup, type Team } from '@ygo/duel/session';
import { inTrouble, type ShadowPower } from '@ygo/duel/shadow';
import { engineDataAvailable, loadEngine } from '../src/duel/engine';

/* A shadow match's cheats (@ygo/duel/shadow): they happen, within their limits, and a duel rebuilt from its answers has the very same ones. */

const deckOf = (id: string) => duelistDeck(duelistById(id)!, 'bc').deck;
describe.skipIf(!engineDataAvailable())('a shadow match', () => {
    let engine: Engine;
    beforeAll(async () => void (engine = await loadEngine()));

    const setup = (seed: number, power: ShadowPower | null, decks: [string, string], team: Team = 1, v: 1 | 2 = 2): DuelSetup => ({
        seed: [`${seed}`, '7', '8', '9'], mode: 'MR1', decks: [deckOf(decks[0]), deckOf(decks[1])], names: ['You', 'Rival'], bots: [true, true], rules: DUEL_RULES, botLevel: 'easy',
        ...(power ? { shadow: { team, power, v } } : {}),
    });
    /** A duel between two bots to its end, and what the engine said on the way. */
    function play(s: DuelSetup, answers?: DuelSession['answers']) {
        const duel = new DuelSession(engine, s), said: OcgMessage[] = [], heart: string[] = [];
        const marked = { team: 0, other: 0 };
        const inner = duel as unknown as { apply: (m: OcgMessage[]) => unknown; runScript: (lua: string) => boolean };
        const apply = inner.apply.bind(duel), run = inner.runScript.bind(duel);
        inner.apply = (m) => {
            said.push(...m);
            const events = apply(m);
            for (const e of events as { k: string; team?: number; fated?: true }[]) if (e.fated) marked[e.k === 'draw' && e.team === s.shadow?.team ? 'team' : 'other']++;
            return events;
        };
        inner.runScript = (lua) => {
            heart.push(lua.startsWith('SHADOW_DRAW') ? 'draw' : 'card');
            expect(run(lua)).toBe(true);
            return true;
        };
        duel.start(answers);
        return { duel, said, heart, marked };
    }
    // (Less the notes on cards: the engine goes through its cards in no set order for those, in any duel.)
    const words = (said: OcgMessage[]) => JSON.stringify(said.filter((m) => m.type !== M.CARD_HINT), (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v));

    // (Version 1 is for the duels begun before he only did it in a tough spot.)
    it.each([1, 2] as const)('Yugi calls on the Heart of the Cards: twice a card, twice a draw, at most, and the same again when rebuilt (v%i)', (v) => {
        let cards = 0, draws = 0;
        for (let seed = 1; seed <= 8; seed++) {
            const s = setup(seed, 'heart', ['kaiba', 'yami_yugi'], 1, v), one = play(s);
            const count = (k: string) => one.heart.filter((x) => x === k).length;
            expect(count('card')).toBeLessThanOrEqual(2);
            expect(count('draw')).toBeLessThanOrEqual(2);
            cards += count('card');
            draws += count('draw');
            // One extra draw is one turn's draw of two, his.
            let turn = 0, his = false, two = 0;
            for (const m of one.said) {
                if (m.type === M.NEW_TURN) { turn++; his = m.player === 1; }
                if (m.type === M.NEW_PHASE && m.phase !== 1) his = false;
                if (m.type === M.DRAW && turn && his && m.player === 1 && m.drawn.length === 2) two++;
            }
            expect(two).toBe(count('draw'));
            // Each time shows as one marked draw in the log, his, and no other draw is marked.
            expect(one.marked).toEqual({ team: one.heart.length, other: 0 });
            const again = play(s, one.duel.answers);
            expect(again.heart).toEqual(one.heart);
            expect(words(again.said)).toBe(words(one.said));
        }
        expect(cards).toBeGreaterThan(3);
        // (In a tough spot he mostly needs a card, so the extra draw has become rare.)
        expect(draws).toBeGreaterThan(v === 1 ? 2 : 0);
    }, 120_000);

    it('he only calls on it in a tough spot: behind and below half his Life Points, or a board about to run him over', () => {
        const mon = (atk: number) => ({ uid: `${atk}`, code: 1, faceUp: true, defense: false, atk, def: 0 });
        const spot = (mine: number[], theirs: number[], lp = 8000, rival = 8000) => inTrouble({ me: { lp, monsters: mine.map(mon) }, opp: { lp: rival, monsters: theirs.map(mon) } } as never);
        // A fair fight, a slightly smaller monster, one small attacker on an empty board: he plays on.
        for (const calm of [spot([], []), spot([1550], [1800]), spot([], [1400]), spot([2500], [1400, 1400, 1400, 1400]), spot([1800], [], 3000, 1000)]) expect(calm).toBe(false);
        for (const tough of [spot([], [2500]), spot([1400], [1800, 1700]), spot([], [1550], 2900, 2900), spot([1800], [], 3000, 5000)]) expect(tough).toBe(true);
    });

    it("the card he calls for is the one he draws, and his Deck keeps the same cards", () => {
        const s = setup(3, 'heart', ['kaiba', 'yami_yugi']);
        const duel = new DuelSession(engine, s);
        const inner = duel as unknown as { apply: (m: OcgMessage[]) => unknown; runScript: (lua: string) => boolean };
        const apply = inner.apply.bind(duel), run = inner.runScript.bind(duel);
        const deck = () => duel.core.duelQueryLocation(duel.handle!, { flags: 1 as never, controller: 1, location: 1 as never }).map((c) => c!.code!);
        let wanted: number | null = null, met = 0;
        inner.runScript = (lua) => {
            const before = deck(), ok = run(lua), after = deck();
            expect([...after].sort()).toEqual([...before].sort());
            if (!lua.startsWith('SHADOW')) wanted = after.at(-1)!;
            return ok;
        };
        inner.apply = (ms) => {
            for (const m of ms) if (m.type === M.DRAW && m.player === 1 && wanted !== null) { expect(m.drawn[0]!.code).toBe(wanted); wanted = null; met++; }
            return apply(ms);
        };
        duel.start();
        expect(met).toBeGreaterThan(0);
    });

    it("Joey's coins and dice lean his way, and the board shows what the cards went by", () => {
        const duel = new DuelSession(engine, setup(5, 'luck', ['joey', 'joey']), { pauseForBot: true });
        const inner = duel as unknown as { apply: (m: OcgMessage[]) => unknown }, apply = inner.apply.bind(duel), shown: string[] = [], said: string[] = [];
        inner.apply = (ms) => {
            for (const m of ms) {
                if (m.type === M.TOSS_COIN) shown.push(`coin ${m.player} ${m.results.map(Number).join()}`);
                if (m.type === M.TOSS_DICE) shown.push(`dice ${m.player} ${m.results.join()}`);
                // What the cards were told, as they say it here: a retry hint would reach the board if ours leaked.
                if (m.type === M.HINT) { expect(BigInt(m.hint) >> 40n).not.toBe(0x5adn); if (BigInt(m.hint) >= 1000000n && BigInt(m.hint) < 9000000n) said.push(`${m.player} ${m.hint}`); }
            }
            return apply(ms);
        };
        duel.start();
        // An effect of no card, at each turn's Main Phase: a pair of coins and a pair of dice for each player; it says what it got as a number.
        expect(duel.runScript(`local k=Effect.GlobalEffect() k:SetType(EFFECT_TYPE_FIELD+EFFECT_TYPE_CONTINUOUS) k:SetCode(EVENT_PHASE_START+PHASE_MAIN1)
k:SetOperation(function() for i=1,40 do for p=0,1 do local a,b=Duel.TossCoin(p,2) local c,d=Duel.TossDice(p,2) Duel.Hint(7,p,1000000+a*1000+b*100+c*10+d) end end end) Duel.RegisterEffect(k,0)`)).toBe(true);
        for (let i = 0; i < 400 && duel.botToThink && duel.turn < 12; i++) duel.botThink();
        expect(said.length).toBeGreaterThan(300);
        const heads = [0, 0], pips = [0, 0], n = [0, 0];
        said.forEach((line, i) => {
            const [p, v] = line.split(' '), [, , , a, b, c, d] = [...v!], who = Number(p);
            expect(shown.slice(i * 2, i * 2 + 2)).toEqual([`coin ${p} ${a},${b}`, `dice ${p} ${c},${d}`]);
            heads[who]! += Number(a) + Number(b);
            pips[who]! += Number(c) + Number(d);
            n[who]! += 2;
        });
        expect(heads[1]! / n[1]!).toBeGreaterThan(0.68);
        expect(heads[1]! / n[1]!).toBeLessThan(0.82);
        expect(heads[0]! / n[0]!).toBeLessThan(0.48);
        expect(pips[1]! / n[1]!).toBeGreaterThan(4.1);
        expect(pips[0]! / n[0]!).toBeLessThan(3.4);
    });

    // A test for each duel: all four in one ran past the time limit on a slow machine.
    it.each([1, 2, 3, 4])('a duel of gamblers comes out the same when rebuilt (seed %i)', (seed) => {
        const gamble = [71625222, 71625222, 71625222, 74137509, 74137509, 74137509, 126218, 126218, 126218, 37313786, 37313786, 37313786];
        const main = [...gamble, ...deckOf('joey').main.filter((c) => !gamble.includes(c)).slice(0, 28)];
        const s = { ...setup(seed, 'luck', ['joey', 'joey']), decks: [{ main, extra: [] }, { main, extra: [] }] as DuelSetup['decks'] }, one = play(s);
        expect(words(play(s, one.duel.answers).said)).toBe(words(one.said));
    });

    it("Pegasus's guesses leave the player's hand and Set cards as they are; anyone else's don't", () => {
        for (const power of ['eye', null] as const) {
            const duel = new DuelSession(engine, setup(4, power, ['kaiba', 'pegasus']), { pauseForBot: true });
            duel.start();
            const lua = guessScript(duel, 1, beliefOf(duel, 1), rng(1));
            expect(lua.includes('Duel.GetFieldGroup(0,LOCATION_HAND,0)')).toBe(power === null);
            expect(/,0,LOCATION_SZONE,0,nil\)/.test(lua)).toBe(power === null);
            expect(duel.runScript(lua)).toBe(true);
            // The player is shown nothing of it: his side of the board is the same as in any duel.
            expect(duel.view(1).opp.hand.every((c) => !c?.code)).toBe(true);
        }
    });

    // It never learned to read a hand it sees, and plays worse for it (duel/README.md): only the copies he plays on in have the real cards.
    it("Pegasus's net is shown what anyone's is", () => {
        const bin = readFileSync(path.resolve(__dirname, '../../web/public/bot/rivals-00001.bin'));
        const data = loadNetData(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer);
        useNetData(data);
        const seenBy = (power: 'eye' | null) => {
            const out: string[] = [];
            const duel = new DuelSession(engine, setup(4, power, ['kaiba', 'pegasus']), {
                answerer: (m, d, t) => {
                    if (t === 1 && netAnswers(m)) out.push(JSON.stringify(observe(d, t, m, null, newMemory(), data.table).obs));
                    return heuristicAnswer(m, d, t);
                }, pauseForBot: true,
            });
            duel.start();
            for (let i = 0; i < 300 && duel.botToThink && duel.turn < 8; i++) duel.botThink();
            return out;
        };
        const his = seenBy('eye');
        expect(his.length).toBeGreaterThan(5);
        expect(his).toEqual(seenBy(null));
    });
});
