import { describe, expect, it } from 'vitest';
import type { DuelAnswer, DuelPrompt } from '@ygo/shared';
import { cardToName, declarable, declarableCard } from '@ygo/duel/declare';
import { DuelSession } from '@ygo/duel/session';
import { engineDataAvailable, loadEngine } from '../src/duel/engine';

// The engine's filter for "declare a card name" (ANNOUNCE_CARD's opcodes): the bot must only name
// cards it allows, or the engine refuses the answer and the duel stops.
const ISTYPE = 0x4000010200000000n, ISCODE = 0x4000010000000000n, NOT = 0x4000000700000000n, AND = 0x4000000400000000n, ALLOW_TOKENS = 0x4000001500000000n;
const TYPE_MONSTER = 0x1n, TYPE_SPELL = 0x2n;
const POT_OF_GREED = 55144522, DARK_MAGICIAN = 46986414, SHEEP_TOKEN = 73915052, ACID_TRAP_HOLE = 41356845;

describe.skipIf(!engineDataAvailable())('the bot declaring a card', () => {
    it('reads the filter as ocgcore does', async () => {
        const engine = await loadEngine();
        const monster = [TYPE_MONSTER, ISTYPE];
        expect(declarable(engine, DARK_MAGICIAN, monster)).toBe(true);
        expect(declarable(engine, POT_OF_GREED, monster)).toBe(false);
        // "Not a Spell, and not Dark Magician".
        const notSpellNorDm = [TYPE_SPELL, ISTYPE, NOT, BigInt(DARK_MAGICIAN), ISCODE, NOT, AND];
        expect(declarable(engine, DARK_MAGICIAN, notSpellNorDm)).toBe(false);
        expect(declarable(engine, POT_OF_GREED, notSpellNorDm)).toBe(false);
        expect(declarable(engine, ACID_TRAP_HOLE, notSpellNorDm)).toBe(true);
        // Tokens only when the filter allows them.
        expect(declarable(engine, SHEEP_TOKEN, [1n])).toBe(false);
        expect(declarable(engine, SHEEP_TOKEN, [1n, ALLOW_TOKENS])).toBe(true);
    });

    it('names a card the rival showed if it fits, else another that does', async () => {
        const engine = await loadEngine();
        expect(declarableCard(engine, [1n], [POT_OF_GREED])).toBe(POT_OF_GREED);
        const pick = declarableCard(engine, [TYPE_MONSTER, ISTYPE], [POT_OF_GREED]);
        expect(pick).not.toBe(POT_OF_GREED);
        expect(declarable(engine, pick!, [TYPE_MONSTER, ISTYPE])).toBe(true);
    });
});

// What the bot names for "declare a card name" (Mind Crush, Prohibition): by rule of thumb, from what
// it knows of the rival's cards, never the cards they hide. It used to name Dark Magician every time.
const RAIGEKI = 12580477, SANGAN = 26202165, SANGAN_2002 = 511002631, CELTIC = 91152256, MYSTICAL_ELF = 15025844, MIND_CRUSH = 15800838;
const ANY = [1n];
describe.skipIf(!engineDataAvailable())('the card the bot names', () => {
    it('is one it saw in the rival\'s hand, before anything they showed', async () => {
        const engine = await loadEngine();
        expect(cardToName(engine, ANY, { inHand: [POT_OF_GREED], shown: [CELTIC, CELTIC] })).toBe(POT_OF_GREED);
    });

    it('else the card the rival showed most, unless every copy of it is used up', async () => {
        const engine = await loadEngine();
        expect(cardToName(engine, ANY, { inHand: [], shown: [MYSTICAL_ELF, CELTIC, CELTIC] })).toBe(CELTIC);
        // All three Celtic Guardians seen: none can be left in their hand or Deck.
        expect(cardToName(engine, ANY, { inHand: [], shown: [MYSTICAL_ELF, CELTIC, CELTIC, CELTIC] })).toBe(MYSTICAL_ELF);
        // A card played as its older version is that card: Sangan as first printed is named as Sangan.
        expect(cardToName(engine, ANY, { inHand: [], shown: [SANGAN_2002, CELTIC] })).toBe(SANGAN);
    });

    it("keeps to the question's filter, and with nothing known names a staple, never the same card for every question", async () => {
        const engine = await loadEngine();
        const monster = [0x1n, ISTYPE];
        expect(cardToName(engine, monster, { inHand: [POT_OF_GREED], shown: [CELTIC] })).toBe(CELTIC);
        expect(cardToName(engine, ANY, { inHand: [], shown: [] })).toBe(RAIGEKI);
        expect(cardToName(engine, monster, { inHand: [], shown: [] })).toBe(SANGAN);
        expect(cardToName(engine, [0x4n, ISTYPE], { inHand: [], shown: [] })).toBe(44095762); // Mirror Force
        expect(cardToName(engine, ANY, { inHand: [], shown: [] })).not.toBe(DARK_MAGICIAN);
    });

    // In a duel: the bot springs Mind Crush on a rival who has been summoning Celtic Guardians and
    // Mystical Elves, and names one of them.
    it('names a card the rival showed when it springs Mind Crush', async () => {
        const engine = await loadEngine();
        const me = Array.from({ length: 40 }, (_, i) => (i % 2 ? CELTIC : MYSTICAL_ELF));
        const duel = new DuelSession(engine, { seed: ['3', '1', '4', '1'], mode: 'MR1', decks: [{ main: me, extra: [] }, { main: Array<number>(40).fill(MIND_CRUSH), extra: [] }], names: ['A', 'B'], bots: [false, true], rules: 2 });
        duel.start();
        const answer = (p: DuelPrompt): DuelAnswer => {
            if (p.kind === 'actions') {
                const act = p.actions.find((a) => a.verb === 'summon');
                return { kind: 'choice', id: act ? act.id : (p.next.find((n) => n.to === 'EP') ?? p.next[p.next.length - 1])!.id };
            }
            if (p.kind === 'chain') return { kind: 'choice', id: p.pass ?? p.options[0]!.id };
            if (p.kind === 'place') return { kind: 'many', ids: p.zones.slice(0, p.count).map((z) => z.id) };
            if (p.kind === 'cards') return p.step ? (p.step.canFinish && p.step.chosen.length >= p.min ? { kind: 'done' } : { kind: 'choice', id: p.cards[0]!.id }) : { kind: 'many', ids: p.cards.slice(0, Math.max(p.min, 1)).map((c) => c.id) };
            if (p.kind === 'yesno') return { kind: 'choice', id: 0 };
            return { kind: 'choice', id: (p as { options: { id: number }[] }).options[0]!.id };
        };
        const declared: number[] = [];
        for (let i = 0; i < 600 && !duel.result && declared.length === 0; i++) {
            const team = duel.waitingFor();
            if (team === null) break;
            const s = duel.state(team, 'd');
            if (s.view.turn > 12) break;
            expect(duel.answer(team, s.seq, answer(s.prompt!))).toBe(true);
            for (const f of duel.takeFrames(0)) for (const e of f.events) if (e.k === 'declare' && e.what === 'card' && e.code) declared.push(e.code);
        }
        expect(declared.length).toBeGreaterThan(0);
        expect([CELTIC, MYSTICAL_ELF]).toContain(declared[0]);
        duel.destroy();
    });
});

