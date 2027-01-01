import { readFileSync } from 'node:fs';
import path from 'node:path';
import { OcgMessageType, OcgResponseType, type OcgResponse } from 'ocgcore-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { heuristicAnswer } from '@ygo/duel/bot';
import type { Engine } from '@ygo/duel/engine';
import { loadNetData, setNetCardRows, useNetData, type FeatureTable } from '@ygo/duel/net/data';
import { EventLog } from '@ygo/duel/net/events';
import { NetBot } from '@ygo/duel/net/netbot';
import type { Policy } from '@ygo/duel/net/policy';
import { WIN_SEARCH, WinSearch } from '@ygo/duel/net/win-search';
import { DUEL_RULES, DuelSession } from '@ygo/duel/session';
import { engineDataAvailable, findDataDir, loadEngine } from '../src/duel/engine';

const GIANT_GERM = 95178994, CHAOS_SORCERER = 9596126, BLUE_EYES = 89631139, KAIBAMAN = 34627841, PREMATURE_BURIAL = 70828912;

// The trained bot looking for a win this turn. The first positions are from a real duel (Dec 24, 2026): the rival at 300 with
// Chaos Sorcerer (2300), and the bot Set Giant Germ (500 damage when it's destroyed by battle), then crashed Cyber Dragon.
describe.skipIf(!engineDataAvailable())('the trained bot looking for a win this turn', () => {
    let engine: Engine, table: FeatureTable;
    /** A stand-in for the net: it likes the last thing offered best, and expects to win `value` (-1 to 1). */
    const policy = (value: number) => ({ evaluate: async (batch: { nOpt: number }[]) => batch.map((o) => ({ logits: Float32Array.from({ length: o.nOpt }, (_, i) => i), value })) }) as unknown as Policy;
    beforeAll(async () => {
        engine = await loadEngine();
        const bin = readFileSync(path.resolve(__dirname, '../../web/public/bot/rivals-00001.bin'));
        const data = loadNetData(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer);
        useNetData(data);
        setNetCardRows(JSON.parse(readFileSync(path.join(findDataDir(), 'cards.json'), 'utf-8')) as Parameters<typeof setNetCardRows>[0]);
        table = data.table;
    });

    /** Player 0's Main Phase on turn 3: `hand` and `grave` its own, the rival at `lp` with Chaos Sorcerer. What the bot does, and whether it won. */
    async function turn(cards: { hand: number[]; grave?: number[] }, lp: number, value = 0, ready = true) {
        const wins = new WinSearch({ ...WIN_SEARCH, budget: 60_000 }, undefined, 5);
        wins.ready = ready;
        const bot = new NetBot(policy(value), table, 0, 1, 0, 0, wins);
        let next: OcgResponse | null = null;
        const deck = { main: Array<number>(40).fill(BLUE_EYES), extra: [], side: [] };
        const duel = new DuelSession(engine, { seed: ['3', '1', '4', '1'], mode: 'MR3', decks: [deck, deck], names: ['A', 'B'], bots: [true, true], rules: DUEL_RULES } as never,
            { pauseForBot: true, unwatched: true, answerer: () => { const x = next!; next = null; return x; } });
        EventLog.attach(duel);
        duel.start();
        const add = (code: number, team: number, where: string, seq = 0, pos = 'POS_FACEUP_ATTACK') => `Debug.AddCard(${code},${team},${team},${where},${seq},${pos})`;
        let set = false;
        for (let n = 0; n < 300 && duel.botToThink && duel.view(0).turn < 4; n++) {
            const q = duel.botQuestion!;
            // (At the end of the rival's turn before: a Main Phase already asked about wouldn't offer them.)
            if (duel.view(0).turn === 2 && q.team === 1 && q.m.type === OcgMessageType.SELECT_IDLECMD && !set) {
                set = true;
                expect(duel.runScript([`Duel.SetLP(1,${lp})`, add(CHAOS_SORCERER, 1, 'LOCATION_MZONE', 2),
                    ...cards.hand.map((c) => add(c, 0, 'LOCATION_HAND')), ...(cards.grave ?? []).map((c) => add(c, 0, 'LOCATION_GRAVE', 0, 'POS_FACEUP'))].join('\n'))).toBe(true);
                next = { type: OcgResponseType.SELECT_IDLECMD, action: 7, index: null } as OcgResponse;
                duel.botThink();
                continue;
            }
            next = set && q.team === 0 ? await bot.answer(q.m, duel, q.team) : heuristicAnswer(q.m, duel, q.team);
            duel.botThink();
        }
        const won = duel.result?.winner === 0;
        duel.destroy();
        return { won, stats: wins.stats };
    }

    it('crashes Giant Germ for its 500 damage when that wins', async () => {
        const { won, stats } = await turn({ hand: [GIANT_GERM] }, 300);
        expect(stats.found).toBeGreaterThan(0);
        expect(won).toBe(true);
    }, 60_000);
    it('brings back Kaibaman for Blue-Eyes', async () => {
        expect((await turn({ hand: [PREMATURE_BURIAL], grave: [KAIBAMAN] }, 300)).won).toBe(true);
    }, 60_000);
    it('finds nothing where there is no win, and does nothing until its cards are there', async () => {
        expect((await turn({ hand: [GIANT_GERM] }, 4000)).stats.found).toBe(0);
        expect((await turn({ hand: [GIANT_GERM] }, 300, 0, false)).stats.asked).toBe(0);
    }, 60_000);
});
