import { OcgMessageType as M, type OcgMessage } from 'ocgcore-wasm';
import { describe, expect, it } from 'vitest';
import { EventLog } from '@ygo/duel/net/events';
import { setNetCardRows } from '@ygo/duel/net/data';
import { guessKind } from '@ygo/duel/net/netbot';
import { engineDataAvailable, loadEngine } from '../src/duel/engine';
import { DuelSession } from '@ygo/duel/session';

const ORDEAL = 39537362, RAIGEKI = 12580477, TRAP_HOLE = 4206964, GEMINI_ELF = 69140098;

// Ordeal of a Traveler asks the attacker what a card picked from the other's hand is: what was shown before counts.
describe.skipIf(!engineDataAvailable())('the bot guessing a card for Ordeal of a Traveler', () => {
    async function guess(hand: number, known: { code: number; unseen?: number }[]) {
        const engine = await loadEngine(), main = Array<number>(40).fill(GEMINI_ELF);
        setNetCardRows({ [RAIGEKI]: { type: 2 }, [TRAP_HOLE]: { type: 4 }, [GEMINI_ELF]: { type: 17 } } as never);
        const duel = new DuelSession(engine, { seed: ['1', '2', '3', '4'], mode: 'MR1', decks: [{ main, extra: [] }, { main, extra: [] }], names: ['A', 'B'], bots: [false, false], rules: 2 });
        const log = EventLog.attach(duel);
        duel.start();
        log.hands[0].known.push(...known.map((k) => ({ code: k.code, since: 1, unseen: k.unseen ?? 0 })));
        duel.chain.push({ code: ORDEAL, team: 1, uid: undefined });
        const view = duel.view(0);
        duel.view = () => ({ ...view, opp: { ...view.opp, hand: view.opp.hand.slice(0, hand) } });
        const answer = guessKind({ type: M.SELECT_OPTION, player: 0, options: [70n, 71n, 72n] } as OcgMessage, duel);
        duel.destroy();
        return (answer as { index: number } | null)?.index;
    }
    it('says Monster of a hand it knows nothing of', async () => expect(await guess(4, [])).toBe(0));
    it('says Spell of the one card left, shown last turn', async () => expect(await guess(1, [{ code: RAIGEKI }])).toBe(1));
    it('says Trap when most of the hand is known to be Traps', async () => expect(await guess(3, [{ code: TRAP_HOLE }, { code: TRAP_HOLE }])).toBe(2));
    it('trusts less what may have been Set since', async () => expect(await guess(1, [{ code: RAIGEKI, unseen: 3 }])).toBe(0));
});
