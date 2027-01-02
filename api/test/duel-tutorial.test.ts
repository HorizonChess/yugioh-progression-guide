import { describe, expect, it } from 'vitest';
import type { DuelAnswer, DuelPrompt } from '@ygo/shared';
import { DuelSession } from '@ygo/duel/session';
import { LESSON, joeyAnswers, lesson, tutorialSetup } from '@ygo/duel/tutorial';
import { ENGINE_DATA_ID, engineDataId } from '@ygo/duel/engine-id';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { engineDataAvailable, findDataDir, loadEngine } from '../src/duel/engine';

/** What a player who does as they're told answers. */
const obey = (p: DuelPrompt): DuelAnswer => {
    if (p.kind === 'actions') return { kind: 'choice', id: (p.actions[0] ?? p.next[0])!.id };
    if (p.kind === 'cards') return p.step ? { kind: 'choice', id: p.cards[0]!.id } : { kind: 'many', ids: [p.cards[0]!.id] };
    if (p.kind === 'place') return { kind: 'choice', id: p.zones[0]!.id };
    return { kind: 'choice', id: (p as Extract<DuelPrompt, { kind: 'chain' }>).options[0]!.id };
};

describe.skipIf(!engineDataAvailable())("the tutorial's duel", () => {
    it('is played with the engine data the site has', () => {
        expect(ENGINE_DATA_ID).toBe(engineDataId(readFileSync(path.join(findDataDir(), 'version.json'), 'utf8')));
    });

    it('goes through every step of the lesson, in order, and ends at exactly 0', async () => {
        const duel = new DuelSession(await loadEngine(), tutorialSetup('You'), { pauseForBot: true });
        duel.start();
        const steps: string[] = [], life: string[] = [], untaught: string[] = [];
        for (let i = 0; i < 400 && !duel.result; i++) {
            if (duel.botToThink) {
                duel.botThink(joeyAnswers(duel.botQuestion!.m, duel.turn));
                continue;
            }
            const s = duel.state(0, 'tutorial'), p = s.prompt!;
            const at = lesson(p, s.view);
            if (process.env.SHOW) console.log(s.view.turn, s.view.phase, at?.step.id ?? '-', s.view.me.lp, s.view.opp.lp, JSON.stringify(at ? at.prompt : p).slice(0, 260));
            if (!at) {
                if (p.kind !== 'chain' || p.pass === null) { untaught.push(`${s.view.turn} ${JSON.stringify(p).slice(0, 300)}`); break; }
                if (!p.quiet) untaught.push(`${s.view.turn} ${p.ask}`);
                expect(duel.answer(0, s.seq, { kind: 'choice', id: p.pass })).toBe(true);
                continue;
            }
            if (steps[steps.length - 1] !== at.step.id) { steps.push(at.step.id); life.push(`${s.view.me.lp}/${s.view.opp.lp}`); }
            expect(duel.answer(0, s.seq, obey(at.prompt))).toBe(true);
        }
        expect(untaught).toEqual([]);
        expect([...new Set(steps)]).toEqual(LESSON.map((l) => l.id)); // (Choosing a zone comes up more than once a turn.)
        expect(duel.result?.winner).toBe(0);
        const end = duel.state(0, 'tutorial').view;
        expect([end.me.lp, end.opp.lp, end.turn]).toEqual([8000, 0, 7]);
    });
});
