import { describe, expect, it } from 'vitest';
import type { DuelAnswer, DuelEvent, DuelPrompt } from '@ygo/shared';
import { engineDataAvailable, loadEngine } from '../src/duel/engine';
import { DuelSession } from '@ygo/duel/session';

const ELF = 15025844, SKULL = 70781052, GIANT = 76184692;
/** Summons what it can, the Skull first, and attacks with the Skull alone. */
const answer = (p: DuelPrompt): DuelAnswer => {
    if (p.kind === 'actions') {
        const act = p.actions.find((a) => a.verb === 'summon' && a.code === SKULL) ?? p.actions.find((a) => a.verb === 'summon' || (a.verb.startsWith('attack') && a.code === SKULL));
        return { kind: 'choice', id: (act ?? p.next.find((n) => n.to === 'BP') ?? p.next.find((n) => n.to === 'EP') ?? p.next[0])!.id };
    }
    if (p.kind === 'chain') return { kind: 'choice', id: p.pass ?? p.options[0]!.id };
    if (p.kind === 'cards') return { kind: 'many', ids: p.cards.slice(0, Math.max(p.min, 1)).map((c) => c.id) };
    if (p.kind === 'place') return { kind: 'many', ids: p.zones.slice(0, p.count).map((z) => z.id) };
    if (p.kind === 'yesno') return { kind: 'choice', id: 1 };
    return { kind: 'choice', id: (p as { options: { id: number }[] }).options[0]!.id };
};

describe.skipIf(!engineDataAvailable())('a monster going to the Graveyard', () => {
    it('is said to be destroyed only when it was: a Tribute is a Tribute', async () => {
        const duel = new DuelSession(await loadEngine(), {
            seed: ['1', '2', '3', '4'], mode: 'MR1', names: ['A', 'B'], bots: [false, false], rules: 4,
            decks: [{ main: [...Array<number>(20).fill(ELF), ...Array<number>(20).fill(SKULL)], extra: [] }, { main: Array<number>(40).fill(GIANT), extra: [] }],
        });
        duel.start();
        const gone: Extract<DuelEvent, { k: 'destroyed' }>[] = [];
        for (let i = 0; i < 300 && !duel.result && !(gone.some((e) => e.code === ELF) && gone.some((e) => e.code === GIANT)); i++) {
            const team = duel.waitingFor()!;
            const s = duel.state(team, 'd');
            expect(duel.answer(team, s.seq, answer(s.prompt!))).toBe(true);
            for (const f of duel.takeFrames(0)) for (const e of f.events) if (e.k === 'destroyed') gone.push(e);
        }
        duel.destroy();
        // The Elf made way for the Skull; the Giant fell to it in battle.
        expect(gone.find((e) => e.code === ELF)?.how).toBe('tribute');
        const giant = gone.find((e) => e.code === GIANT);
        expect(giant).toBeTruthy();
        expect(giant!.how).toBeUndefined();
    });
});
