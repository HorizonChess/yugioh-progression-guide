import { describe, expect, it } from 'vitest';
import type { DuelAnswer, DuelPrompt } from '@ygo/shared';
import { DuelSession } from '@ygo/duel/session';
import { answersOf, sideDeck, type SideDeck } from '@ygo/duel/side';
import { engineDataAvailable, loadEngine } from '../src/duel/engine';

// The bot side decks between games of a match: answers to what its rival showed come in, the cards
// that do least against it go out.
const MST = 5318639, HEAVY_STORM = 19613556, BREAKER = 71413901, TRAP_HOLE = 4206964, RAIGEKI = 12580477, MIRROR_FORCE = 44095762;
const MONSTER_REBORN = 83764718, POT_OF_GREED = 55144522, REINFORCEMENTS = 17814387, SWORDS = 72302403;
const BLUE_EYES = 89631139, MYSTICAL_ELF = 15025844, CELTIC = 91152256, GEMINI_ELF = 69140098, SANGAN = 26202165;

const sameCards = (a: SideDeck, b: SideDeck) => [...a.main, ...a.extra, ...a.side].sort().join() === [...b.main, ...b.extra, ...b.side].sort().join();
const count = (list: number[], code: number) => list.filter((c) => c === code).length;

/** 20 monsters (the 3 Mystical Elves its weakest) and 20 Spells and Traps that answer nothing. */
const DECK: SideDeck = {
    main: [
        ...Array<number>(3).fill(BLUE_EYES), ...Array<number>(3).fill(GEMINI_ELF), ...Array<number>(3).fill(SANGAN), ...Array<number>(11).fill(CELTIC), ...Array<number>(3).fill(MYSTICAL_ELF),
        ...Array<number>(3).fill(POT_OF_GREED), ...Array<number>(3).fill(MONSTER_REBORN), ...Array<number>(11).fill(REINFORCEMENTS),
    ].slice(0, 40),
    extra: [],
    side: [MST, MST, MST, TRAP_HOLE, TRAP_HOLE, TRAP_HOLE],
};

describe.skipIf(!engineDataAvailable())('the bot side decking', () => {
    it('reads from a card\'s script what it removes', async () => {
        const engine = await loadEngine();
        expect(answersOf(engine, MST)).toEqual({ backrow: true, monsters: false });
        expect(answersOf(engine, HEAVY_STORM)).toEqual({ backrow: true, monsters: false });
        expect(answersOf(engine, BREAKER)).toEqual({ backrow: true, monsters: true });
        for (const code of [TRAP_HOLE, RAIGEKI, MIRROR_FORCE]) expect(answersOf(engine, code)).toEqual({ backrow: false, monsters: true });
        for (const code of [MONSTER_REBORN, POT_OF_GREED, REINFORCEMENTS, SWORDS, BLUE_EYES]) expect(answersOf(engine, code)).toEqual({ backrow: false, monsters: false });
    });

    it('keeps the deck as registered when it saw nothing, or has no side deck', async () => {
        const engine = await loadEngine();
        expect(sideDeck(engine, DECK, [], 1)).toEqual(DECK);
        const noSide = { ...DECK, side: [] };
        expect(sideDeck(engine, noSide, [MIRROR_FORCE, MIRROR_FORCE, REINFORCEMENTS], 1)).toEqual(noSide);
    });

    it('sides in Spell and Trap removal against a rival who showed a lot of backrow, for its weakest cards', async () => {
        const engine = await loadEngine();
        const sided = sideDeck(engine, DECK, [MIRROR_FORCE, TRAP_HOLE, REINFORCEMENTS, SWORDS, CELTIC], 1);
        expect(count(sided.main, MST)).toBe(3);
        // The three Mystical Elves (800 ATK) went out; nothing that answers monsters came in, as none were shown.
        expect(count(sided.main, MYSTICAL_ELF)).toBe(0);
        expect(count(sided.side, MYSTICAL_ELF)).toBe(3);
        expect(count(sided.main, TRAP_HOLE)).toBe(0);
        // Each part keeps its size, and no card came from outside the deck.
        expect([sided.main.length, sided.extra.length, sided.side.length]).toEqual([40, 0, 6]);
        expect(sameCards(sided, DECK)).toBe(true);
    });

    it('sides in monster removal against big monsters, and not against small ones', async () => {
        const engine = await loadEngine();
        const big = sideDeck(engine, DECK, [BLUE_EYES, BLUE_EYES, GEMINI_ELF, GEMINI_ELF], 1);
        expect(count(big.main, TRAP_HOLE)).toBe(3);
        expect(count(big.main, MST)).toBe(0);
        expect(sameCards(big, DECK)).toBe(true);
        expect(sideDeck(engine, DECK, [MYSTICAL_ELF, CELTIC, SANGAN], 1)).toEqual(DECK);
    });

    it('weighs what it saw by the games played: one Trap over two games is too little to side for', async () => {
        const engine = await loadEngine();
        expect(sideDeck(engine, DECK, [MIRROR_FORCE], 2)).toEqual(DECK);
        expect(count(sideDeck(engine, DECK, [MIRROR_FORCE, MIRROR_FORCE, REINFORCEMENTS, SWORDS, TRAP_HOLE, REINFORCEMENTS], 2).main, MST)).toBe(3);
    });

    it('never leaves the deck short of monsters: with only 14, a Spell or Trap goes out instead', async () => {
        const engine = await loadEngine();
        const lean: SideDeck = { main: [...Array<number>(14).fill(MYSTICAL_ELF), ...Array<number>(26).fill(REINFORCEMENTS)], extra: [], side: [MST, MST, MST] };
        const sided = sideDeck(engine, lean, [MIRROR_FORCE, MIRROR_FORCE, SWORDS, REINFORCEMENTS], 1);
        expect(count(sided.main, MST)).toBe(3);
        expect(count(sided.main, MYSTICAL_ELF)).toBe(14);
    });
});

// What a player showed is what the rival saw face up: a summoned monster, not a Set Trap never sprung.
describe.skipIf(!engineDataAvailable())('the cards a player shows', () => {
    it("are the face-up ones, never a Set card the rival didn't see", async () => {
        const engine = await loadEngine();
        const deck = { main: [...Array<number>(20).fill(CELTIC), ...Array<number>(20).fill(TRAP_HOLE)], extra: [] };
        const duel = new DuelSession(engine, { seed: ['1', '2', '3', '4'], mode: 'MR1', decks: [deck, { main: Array<number>(40).fill(MYSTICAL_ELF), extra: [] }], names: ['A', 'B'], bots: [false, false], rules: 2 });
        duel.start();
        const answer = (p: DuelPrompt): DuelAnswer => {
            if (p.kind === 'actions') {
                // Summon, else Set a Trap, else on to the End Phase (no attacks).
                const act = p.actions.find((a) => a.verb === 'summon') ?? p.actions.find((a) => a.verb === 'set-spell');
                return { kind: 'choice', id: act ? act.id : (p.next.find((n) => n.to === 'EP') ?? p.next[p.next.length - 1])!.id };
            }
            if (p.kind === 'chain') return { kind: 'choice', id: p.pass ?? p.options[0]!.id };
            if (p.kind === 'place') return { kind: 'many', ids: p.zones.slice(0, p.count).map((z) => z.id) };
            if (p.kind === 'cards') return p.step ? (p.step.canFinish && p.step.chosen.length >= p.min ? { kind: 'done' } : { kind: 'choice', id: p.cards[0]!.id }) : { kind: 'many', ids: p.cards.slice(0, Math.max(p.min, 1)).map((c) => c.id) };
            if (p.kind === 'yesno') return { kind: 'choice', id: 0 };
            return { kind: 'choice', id: (p as { options: { id: number }[] }).options[0]!.id };
        };
        for (let i = 0; i < 300; i++) {
            const team = duel.waitingFor();
            if (team === null) break;
            const s = duel.state(team, 'd');
            if (s.view.turn > 4) break;
            expect(duel.answer(team, s.seq, answer(s.prompt!))).toBe(true);
        }
        const set = duel.view(0).me.spells.filter((c) => c?.code === TRAP_HOLE).length;
        expect(set).toBeGreaterThan(0);
        const shown = duel.shown(0);
        expect(shown).toContain(CELTIC);
        // Its Set Trap Holes were never shown; and nothing of B's is counted as A's.
        expect(shown).not.toContain(TRAP_HOLE);
        expect(shown).not.toContain(MYSTICAL_ELF);
        expect(duel.shown(1).every((c) => c === MYSTICAL_ELF)).toBe(true);
        duel.destroy();
    });
});
