import { beforeAll, describe, expect, it } from 'vitest';
import { OcgMessageType as M, OcgResponseType as R, SelectIdleCMDAction, type OcgResponse } from 'ocgcore-wasm';
import { heuristicAnswer } from '@ygo/duel/bot';
import type { Engine } from '@ygo/duel/engine';
import { DUEL_RULES, DuelSession } from '@ygo/duel/session';
import { engineDataAvailable, loadEngine } from '../src/duel/engine';

// Two Manticores of Darkness bring each other back in the End Phase for ever, if their player always says yes.
const MANTICORE = 77121851, GRACEFUL_CHARITY = 79571449;
describe.skipIf(!engineDataAvailable())('a bot in an endless loop', () => {
    let engine: Engine;
    beforeAll(async () => { engine = await loadEngine(); });
    it('stops after a few rounds, and the duel goes on', () => {
        const deck = { main: Array.from({ length: 40 }, (_, i) => (i % 2 ? MANTICORE : GRACEFUL_CHARITY)), extra: [], side: [] };
        let next: OcgResponse | null = null, yes = 0, most = 0;
        const duel = new DuelSession(engine, { seed: ['1', '2', '3', '4'], mode: 'MR3', decks: [deck, deck], names: ['A', 'B'], bots: [true, true], rules: DUEL_RULES } as never,
            { pauseForBot: true, unwatched: true, answerer: () => { const x = next!; next = null; return x; } });
        duel.start();
        let turn = 0;
        for (let n = 0; n < 3000 && duel.botToThink && turn < 8; n++) {
            const q = duel.botQuestion!, now = duel.view(0).turn, before = duel.answers.length;
            if (now !== turn) { turn = now; yes = 0; }
            // (Always yes: the worst a bot can do.)
            next = q.m.type === M.SELECT_IDLECMD && q.m.activates.length ? { type: R.SELECT_IDLECMD, action: SelectIdleCMDAction.SELECT_ACTIVATE, index: 0 }
                : q.m.type === M.SELECT_EFFECTYN ? { type: R.SELECT_EFFECTYN, yes: true } : q.m.type === M.SELECT_CHAIN && q.m.selects.length ? { type: R.SELECT_CHAIN, index: 0 } : heuristicAnswer(q.m, duel, q.team);
            duel.botThink();
            const a = duel.answers[before]!;
            if ((a.type === R.SELECT_EFFECTYN && a.yes) || (a.type === R.SELECT_CHAIN && a.index !== null)) most = Math.max(most, ++yes);
        }
        // (It did get into the loop, and out of it again.)
        expect(most).toBeGreaterThanOrEqual(6);
        // (Over in the third turn: so many Graceful Charities empty the Deck.)
        expect(duel.result?.winner).not.toBeUndefined();
        expect(turn).toBeGreaterThan(1);
        duel.destroy();
    }, 30_000);
});
