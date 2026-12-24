import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { OcgMessage, OcgResponse } from 'ocgcore-wasm';
import { describe, expect, it } from 'vitest';
import { heuristicAnswer } from '@ygo/duel/bot';
import { loadNetData, useNetData, type FeatureTable } from '@ygo/duel/net/data';
import { applyChoice, netAnswers, newMemory, observe, type Built } from '@ygo/duel/net/obs';
import { DUEL_RULES, DuelSession, type Team } from '@ygo/duel/session';
import { engineDataAvailable, loadEngine } from '../src/duel/engine';

const PANTHER_WARRIOR = 42035044; // Must Tribute 1 other monster to declare an attack.
const MANTICORE = 77121851; // Sent to the Graveyard: comes back in the End Phase for another Beast, itself a Manticore.
const BATTLE_OX = 5053103;

const enough = new Error('enough');

// The trained bot plays its best option each time: the same question gets the same answer, so a move that leads
// straight back to where it was would be made for good, and the duel never go on.
describe.skipIf(!engineDataAvailable())('the trained bot going round in circles', () => {
    /** Plays as a net that would always choose by `want`; returns the most decisions either side made in one turn. */
    async function mostInATurn(main: number[], want: (b: Built, turn: number) => number): Promise<{ most: number; turns: number; picked: Map<string, number> }> {
        const engine = await loadEngine();
        const bin = readFileSync(path.resolve(__dirname, '../../web/public/bot/taught-00240.bin'));
        const data = loadNetData(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer);
        useNetData(data);
        const table: FeatureTable = data.table;
        const mem = [newMemory(), newMemory()];
        const perTurn = new Map<number, number>(), picked = new Map<string, number>();
        let decisions = 0, turns = 0;
        const answerer = (m: OcgMessage, d: DuelSession, t: Team): OcgResponse => {
            const turn = d.view(t).turn;
            turns = turn;
            perTurn.set(turn, (perTurn.get(turn) ?? 0) + 1);
            if (++decisions > 1500 || perTurn.get(turn)! > 400 || turn > 12) throw enough;
            if (!netAnswers(m)) return heuristicAnswer(m, d, t);
            let pending = null as Parameters<typeof observe>[3];
            for (;;) {
                const built = observe(d, t, m, pending, mem[t]!, table);
                const i = built.options.length > 1 ? want(built, turn) : 0;
                const kind = (built.options[i] as unknown as { kind: string }).kind;
                picked.set(kind, (picked.get(kind) ?? 0) + 1);
                const r = applyChoice(m, built, i, pending, mem[t]!);
                if ('answer' in r) return r.answer;
                pending = r.pending;
            }
        };
        const deck = { name: 'loop', main, extra: [], side: [] };
        const duel = new DuelSession(engine, { seed: ['41001', '11400714819323198485', '77', '2685821657736338717'], mode: 'MR3', decks: [deck, deck], names: ['A', 'B'], bots: [true, true], rules: DUEL_RULES } as never, { answerer });
        try {
            duel.start();
        } catch (e) {
            if (e !== enough) throw e;
        }
        return { most: Math.max(...perTurn.values()), turns, picked };
    }
    /** The first of these kinds of option on offer, else the last option. */
    const prefer = (...kinds: string[]) => (b: Built): number => {
        const all = b.options.map((o) => (o as unknown as { kind: string }).kind);
        for (const k of kinds) if (all.includes(k)) return all.indexOf(k);
        return all.length - 1;
    };
    const copies = (...codes: number[]) => Array.from({ length: 40 }, (_, i) => codes[i % codes.length]!);

    it('does not declare for good an attack whose Tribute it refuses', async () => {
        const { most, turns, picked } = await mostInATurn(copies(PANTHER_WARRIOR, BATTLE_OX), prefer('summon', 'to_bp', 'attack', 'finish', 'to_ep'));
        expect(picked.get('attack')).toBeGreaterThan(0);
        expect(most).toBeLessThan(100);
        expect(turns).toBeGreaterThan(8);
    }, 60_000);

    it('does not bring two Manticores of Darkness back for good', async () => {
        const { most, turns, picked } = await mostInATurn(copies(MANTICORE, BATTLE_OX), (b, turn) => {
            // A Manticore out on each side by turn 4, against each other from turn 5, and each the other's cost.
            const other = b.options.findIndex((o) => {
                const x = o as unknown as { kind: string; ptr?: { code?: number } | null };
                return (x.kind === 'pick' || x.kind === 'summon') && x.ptr?.code === MANTICORE;
            });
            return other >= 0 ? other : prefer('yes', 'chain', 'summon', ...(turn >= 5 ? ['to_bp', 'attack'] : []), 'pick', 'finish', 'to_ep')(b);
        });
        expect((picked.get('yes') ?? 0) + (picked.get('chain') ?? 0)).toBeGreaterThan(5);
        expect(most).toBeLessThan(200);
        expect(turns).toBeGreaterThan(8);
    }, 60_000);
});
