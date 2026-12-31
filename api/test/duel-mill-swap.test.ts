import { describe, expect, it } from 'vitest';
import type { DuelAnswer, DuelEvent, DuelPrompt } from '@ygo/shared';
import { DuelSession, type Team } from '@ygo/duel/session';
import { engineDataAvailable, loadEngine } from '../src/duel/engine';

// Cards that move many cards between the Deck and the Graveyard at once, or turn the Deck over:
// the board is told every card that moves, and the piles it shows are the engine's.
const CHARGE = 94886282, LYLA = 22624373, EXCHANGE = 17484499, CONVULSION = 62966332, CELTIC = 91152256;

const plain = (p: DuelPrompt): DuelAnswer => {
    if (p.kind === 'actions') return { kind: 'choice', id: (p.next.find((n) => n.to === 'EP') ?? p.next[p.next.length - 1])!.id };
    if (p.kind === 'chain') return { kind: 'choice', id: p.pass ?? p.options[0]!.id };
    if (p.kind === 'place') return { kind: 'many', ids: p.zones.slice(0, p.count).map((z) => z.id) };
    if (p.kind === 'cards') return p.step ? (p.step.canFinish && p.step.chosen.length >= p.min ? { kind: 'done' } : { kind: 'choice', id: p.cards[0]!.id }) : { kind: 'many', ids: p.cards.slice(0, Math.max(p.min, 1)).map((c) => c.id) };
    if (p.kind === 'yesno') return { kind: 'choice', id: 1 };
    return { kind: 'choice', id: (p as { options: { id: number }[] }).options[0]!.id };
};

/** Plays `duel` with team 0 answering by `mine` and team 1 by `theirs` (else plainly), until `done` or turn `turns`. Returns what each team was shown. */
function play(duel: DuelSession, mine: (p: DuelPrompt) => DuelAnswer | null, done: () => boolean, turns = 12, theirs: (p: DuelPrompt) => DuelAnswer | null = () => null) {
    const shown: [DuelEvent[], DuelEvent[]] = [[], []];
    for (let i = 0; i < 2000 && !duel.result && !done(); i++) {
        const team = duel.waitingFor();
        if (team === null) break;
        const s = duel.state(team, 'd');
        if (s.view.turn > turns) break;
        const a = (team === 0 ? mine(s.prompt!) : theirs(s.prompt!)) ?? plain(s.prompt!);
        expect(duel.answer(team, s.seq, a)).toBe(true);
        for (const t of [0, 1] as Team[]) for (const f of duel.takeFrames(t)) shown[t].push(...f.events);
    }
    return shown;
}
const act = (p: DuelPrompt, code: number, verb = 'activate') => {
    const a = p.kind === 'actions' && p.actions.find((x) => x.verb === verb && x.code === code);
    return a ? ({ kind: 'choice', id: a.id } as DuelAnswer) : null;
};

describe.skipIf(!engineDataAvailable())('milling and swapping the Deck', () => {
    it('mills several cards at once: each flies from the Deck to the Graveyard, face up, for both players', async () => {
        const engine = await loadEngine();
        const deck = Array.from({ length: 40 }, (_, i) => (i % 2 ? CHARGE : LYLA));
        const duel = new DuelSession(engine, { seed: ['7', '7', '7', '7'], mode: 'MR1', decks: [{ main: deck, extra: [] }, { main: Array<number>(40).fill(CELTIC), extra: [] }], names: ['A', 'B'], bots: [false, false], rules: 2 });
        duel.start();
        let charged = false;
        const shown = play(duel, (p) => {
            const a = charged ? null : act(p, CHARGE);
            if (a) charged = true;
            return a;
        }, () => charged && duel.waitingFor() === 0 && duel.state(0, 'd').prompt?.kind === 'actions');
        expect(charged).toBe(true);
        for (const [team, side] of [[0, 'me'], [1, 'opp']] as const) {
            const milled = shown[team].filter((e): e is Extract<DuelEvent, { k: 'move' }> => e.k === 'move' && e.from === 'deck' && e.to === 'grave' && e.side === side);
            expect(milled).toHaveLength(3);
            // Each one named, so the board can fly its face: all three in one step of the duel.
            expect(milled.every((e) => e.code > 0)).toBe(true);
            expect(new Set(milled.map((e) => e.uid)).size).toBe(3);
        }
        const view = duel.view(0);
        // The Graveyard holds the three and Charge itself; the Deck lost them and the Lightsworn it added.
        expect(view.me.grave).toHaveLength(4);
        expect(view.me.deck).toBe(40 - 5 - 1 - 3 - 1);
        duel.destroy();
    });

    it("swaps the Deck and the Graveyard (Exchange of the Spirit): the piles shown are the engine's, the Deck face down", async () => {
        const engine = await loadEngine();
        // Both mill with Charge until each Graveyard holds 15 cards (it needs both), then A springs its Set Exchange of the Spirit.
        const deck = [...Array<number>(8).fill(EXCHANGE), ...Array.from({ length: 32 }, (_, i) => (i % 2 ? CHARGE : LYLA))];
        const mill = Array.from({ length: 40 }, (_, i) => (i % 2 ? CHARGE : LYLA));
        const duel = new DuelSession(engine, { seed: ['2', '4', '6', '8'], mode: 'MR1', decks: [{ main: deck, extra: [] }, { main: mill, extra: [] }], names: ['A', 'B'], bots: [false, false], rules: 2 });
        duel.start();
        let before: { deck: number; grave: number; rivalDeck: number; rivalGrave: number; rivalHand: number; uids: string[] } | null = null;
        const shown = play(duel, (p) => {
            const v = duel.view(0);
            if (p.kind === 'chain') {
                const o = p.options.find((x) => x.code === EXCHANGE);
                // On its own, so nothing else on the chain moves cards after it.
                if (o && !v.chain.length) {
                    before = { deck: v.me.deck, grave: v.me.grave.length, rivalDeck: v.opp.deck, rivalGrave: v.opp.grave.length, rivalHand: v.opp.hand.length, uids: [...v.me.grave, ...v.opp.grave].map((c) => c.uid) };
                    return { kind: 'choice', id: o.id };
                }
                return null;
            }
            return act(p, EXCHANGE) ?? (v.me.spells.some((c) => c && !c.faceUp) ? null : act(p, EXCHANGE, 'set-spell')) ?? act(p, CHARGE) ?? act(p, LYLA, 'summon');
        }, () => before !== null && !duel.view(0).chain.length, 30, (p) => act(p, CHARGE) ?? act(p, LYLA, 'summon'));
        expect(before).not.toBeNull();
        const b = before!;
        const after = duel.view(0);
        // Each player's Deck is what their Graveyard was, and the other way round (Exchange itself goes to the new Graveyard).
        expect(after.me.deck).toBe(b.grave);
        expect(after.me.grave.length).toBe(b.deck + 1);
        // (The rival may have drawn for their turn since: a card from their new Deck.)
        expect(after.opp.deck + (after.opp.hand.length - b.rivalHand)).toBe(b.rivalGrave);
        expect(after.opp.grave.length).toBe(b.rivalDeck);
        // The Graveyard is face up for both players, every card named; the Deck stays face down to both.
        for (const team of [0, 1] as const) {
            const v = duel.view(team);
            const mine = team === 0 ? v.me : v.opp;
            expect(mine.grave.every((c) => c.code > 0)).toBe(true);
            expect(new Set(mine.grave.map((c) => c.uid)).size).toBe(mine.grave.length);
            expect(mine.deckTop).toBeUndefined();
        }
        // The cards now in each Graveyard are new to the board: none takes the place (and the uid) of
        // a card that went into the Deck, so none flies from where another card was.
        expect([...after.me.grave, ...after.opp.grave].filter((c) => b.uids.includes(c.uid) && c.code !== EXCHANGE)).toEqual([]);
        // Both Decks were shuffled, and the board was told.
        expect(shown[0].filter((e) => e.k === 'shuffle').map((e) => (e as { side: string }).side)).toEqual(expect.arrayContaining(['me', 'opp']));
        duel.destroy();
    });

    it('turns the Decks over (Convulsion of Nature): the top card shows on both, and changes after a draw', async () => {
        const engine = await loadEngine();
        const deck = [...Array<number>(20).fill(CONVULSION), ...Array<number>(20).fill(LYLA)];
        const duel = new DuelSession(engine, { seed: ['9', '8', '7', '6'], mode: 'MR1', decks: [{ main: deck, extra: [] }, { main: Array<number>(40).fill(CELTIC), extra: [] }], names: ['A', 'B'], bots: [false, false], rules: 2 });
        duel.start();
        let on = false;
        play(duel, (p) => {
            const a = on ? null : act(p, CONVULSION);
            if (a) on = true;
            return a;
        }, () => on && duel.waitingFor() === 0 && duel.state(0, 'd').prompt?.kind === 'actions');
        expect(on).toBe(true);
        const top = duel.view(0).me.deckTop;
        expect(top).toBeGreaterThan(0);
        // The rival sees the same top card; both players' Decks are turned over.
        expect(duel.view(1).opp.deckTop).toBe(top);
        expect(duel.view(0).opp.deckTop).toBe(CELTIC);
        // Through the rival's turn to the next draw: the card on top is the one now on top.
        const turn = duel.view(0).turn;
        play(duel, () => null, () => duel.view(0).turn >= turn + 2 && duel.waitingFor() === 0);
        expect(duel.view(0).me.hand.map((c) => c.code)).toContain(top);
        expect(duel.view(0).me.deckTop).toBeGreaterThan(0);
        duel.destroy();
    });
});
