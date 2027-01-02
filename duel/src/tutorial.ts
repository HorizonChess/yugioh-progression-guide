import { OcgMessageType as M, OcgResponseType as R, SelectBattleCMDAction as B, SelectIdleCMDAction as I, type OcgMessage, type OcgResponse } from 'ocgcore-wasm';
import type { ActionVerb, DuelPrompt, DuelView, Phase } from '@ygo/shared';
import type { DuelSetup } from './session';

/*
 * The tutorial's duel: you against Joey, with both Decks stacked, Joey's moves written down, and one thing to do at a time. It runs
 * on the real engine, so everything that happens in it is the game's own rules; only the choices are narrowed (`lesson`).
 *
 *   1  you   Normal Summon, Set a Trap, end the turn          4  Joey  attacks into a Set monster's DEF (-200)
 *   2  Joey  summons; your Trap Hole answers                  5  you   Equip Spell, Set a flip monster, battle ATK against ATK (-500)
 *   3  you   a Spell, a direct attack (-1800), Set to defend  6  Joey  Fissure: your chain; then he flips your Man-Eater Bug
 *   7  you   Tribute Summon, Fusion Summon, and the last 5500
 *
 * The numbers are meant to come out at exactly 0: api/test/duel-tutorial.test.ts plays it through.
 */

const C = {
    laJinn: 97590747, trapHole: 4206964, elf: 15025844, skull: 70781052, redEyes: 74677422, jammer: 77414722, pot: 55144522, pendant: 65169794,
    imp: 41392891, bug: 54652250, polymerization: 24094653, blackSkull: 11901678, axeRaider: 48305365, gearfried: 423705, ox: 5053103, fissure: 66788016, soldier: 13039848,
} as const;

/** In the order they're drawn: five in the opening hand, then one a turn (Pot of Greed draws the next two). The rest is never reached. */
const YOURS = [C.laJinn, C.trapHole, C.elf, C.skull, C.redEyes, C.jammer, C.pot, C.pendant, C.imp, C.bug, C.polymerization];
const JOEYS = [C.axeRaider, C.gearfried, C.ox, C.fissure, C.soldier, C.soldier, C.soldier];
const filled = (order: readonly number[], rest: number) => [...order, ...Array<number>(40 - order.length).fill(rest)];

export const tutorialSetup = (you: string): DuelSetup => ({
    seed: ['1', '2', '3', '4'],
    mode: 'MR1',
    decks: [{ main: filled(YOURS, C.imp), extra: [C.blackSkull] }, { main: filled(JOEYS, C.soldier), extra: [] }],
    names: [you, 'Joey Wheeler'],
    bots: [false, true],
    rules: 4,
    stacked: true,
});

/** Joey's answer to the engine's question; undefined where any will do (which zone). */
export function joeyAnswers(m: OcgMessage, turn: number): OcgResponse | undefined {
    if (m.type === M.SELECT_IDLECMD) {
        const spell = m.activates.findIndex((c) => c.code === C.fissure);
        if (turn === 6 && spell >= 0) return { type: R.SELECT_IDLECMD, action: I.SELECT_ACTIVATE, index: spell };
        const who = { 2: C.axeRaider, 4: C.gearfried, 6: C.ox }[turn];
        const summon = m.summons.findIndex((c) => c.code === who);
        if (summon >= 0) return { type: R.SELECT_IDLECMD, action: I.SELECT_SUMMON, index: summon };
        return { type: R.SELECT_IDLECMD, action: m.to_bp && turn > 2 ? I.TO_BP : I.TO_EP, index: null };
    }
    if (m.type === M.SELECT_BATTLECMD) return m.attacks.length ? { type: R.SELECT_BATTLECMD, action: B.SELECT_BATTLE, index: 0 } : { type: R.SELECT_BATTLECMD, action: B.TO_EP, index: null };
    // What he attacks: whatever is face-down.
    if (m.type === M.SELECT_CARD) return { type: R.SELECT_CARD, indicies: [Math.max(0, m.selects.findIndex((c) => (c.position & 0xa) !== 0))] };
    if (m.type === M.SELECT_CHAIN && !m.forced) return { type: R.SELECT_CHAIN, index: null };
    return undefined;
}

/** A thing Yugi says. `at`: what he points at (a CSS selector on the duel screen); without one, what there is to tap. */
export interface LessonLine { text: string; at?: string }
export interface LessonStep {
    id: string;
    turn: number;
    phase?: Phase;
    /** The one thing there is to do: a card's action, a phase to go to, or a card to pick. */
    want: { verb: ActionVerb; code: number } | { to: 'BP' | 'M2' | 'EP' } | { use: number } | { pick: number; side?: 'opp' } | { place: 'monster' | 'spell' } | { stand: true };
    /** What he explains first, a tap at a time; then what to do, which stays up until it's done. */
    say?: LessonLine[];
    do: string;
}

const LP_OPP = '.df-lp--opp', LP_ME = '.df-lp--me', HAND = '.df-hand';
const card = (code: number) => `.df-arena [data-code="${code}"]`;

/**
 * Every step in order. Which one it is follows from the duel alone: the first of this turn whose move the engine offers, so a move
 * taken back, or a phase with nothing left in it, finds its own way.
 */
export const LESSON: readonly LessonStep[] = [
    {
        id: 'summon', turn: 1, want: { verb: 'summon', code: C.laJinn },
        say: [
            { text: "Here's your hand. You start with five cards, and draw one more at the start of each of your turns.", at: HAND },
            { text: "La Jinn has 1800 ATK, a strong start. Summoning puts a monster on the field, ready to fight.", at: card(C.laJinn) },
            { text: "You get one Normal Summon each turn, so always ask yourself which monster you need most." },
        ],
        do: 'Tap La Jinn, then Normal Summon.',
    },
    { id: 'zone', turn: 1, want: { place: 'monster' }, do: 'Your monsters stand in this row. Tap any glowing zone.' },
    {
        id: 'trap', turn: 1, want: { verb: 'set-spell', code: C.trapHole },
        say: [
            { text: "La Jinn is ready. Now a surprise for Joey: a Trap Card. You Set it first, face-down, and spring it on a later turn, even during his!", at: card(C.trapHole) },
            { text: "Not sure what a card does? Tap it and read its text. That's what decides what it can do, and when." },
        ],
        do: 'Tap Trap Hole, then Set.',
    },
    { id: 'zone-back', turn: 1, want: { place: 'spell' }, do: 'Spells and Traps go in the row behind. Tap a glowing zone.' },
    {
        id: 'end', turn: 1, want: { to: 'EP' },
        say: [{ text: "Whoever goes first can't attack on that first turn, so that's all for now." }],
        do: 'Tap EP, the End Phase, to end your turn.',
    },
    {
        id: 'trap-hole', turn: 2, want: { use: C.trapHole },
        say: [
            { text: "Joey summoned Axe Raider, with 1700 ATK.", at: card(C.axeRaider) },
            { text: "Remember Trap Hole's text? When a monster with 1000 or more ATK is summoned, destroy it. This is our chance!", at: card(C.trapHole) },
        ],
        do: 'Tap Trap Hole, then Activate.',
    },
    {
        id: 'spell', turn: 3, want: { verb: 'activate', code: C.pot },
        say: [
            { text: "It worked! Axe Raider went to the Graveyard, the pile for cards that were destroyed or used up.", at: '[data-pile="opp:grave"]' },
            { text: "Your turn again, and you drew Pot of Greed. It's a Spell Card: on your own turn, you can use it straight from your hand.", at: card(C.pot) },
        ],
        do: 'Tap Pot of Greed, then Activate.',
    },
    { id: 'zone-spell', turn: 3, want: { place: 'spell' }, do: 'Tap a glowing zone to play it there.' },
    {
        id: 'battle', turn: 3, phase: 'M1', want: { to: 'BP' },
        say: [
            { text: "Two more cards! The more cards you have, the more answers you have." },
            { text: "A turn moves through phases. This is Main Phase 1, for summoning and playing cards. Attacks come next, in the Battle Phase.", at: '.df-phase[aria-label="Battle"]' },
        ],
        do: 'Tap BP, the Battle Phase.',
    },
    {
        id: 'direct', turn: 3, want: { verb: 'attack-direct', code: C.laJinn },
        say: [{ text: "Joey has no monsters to protect him, so La Jinn can attack him directly. He'll lose its full 1800 ATK.", at: LP_OPP }],
        do: 'Tap La Jinn, then Attack directly.',
    },
    {
        id: 'main-2', turn: 3, phase: 'BP', want: { to: 'M2' },
        say: [
            { text: "A clean hit! Each monster can attack once a turn. After the battle comes Main Phase 2, one more chance to play cards." },
        ],
        do: 'Tap M2, Main Phase 2.',
    },
    {
        id: 'set', turn: 3, want: { verb: 'set', code: C.elf },
        say: [
            { text: "You still have this turn's summon. Mystical Elf has only 800 ATK, but look at her DEF: 2000.", at: card(C.elf) },
            { text: "Monsters stand upright to attack, or sideways to defend. To Set one is to put it down sideways and face-down: Joey won't know what she is." },
            { text: "If he attacks her, it's her DEF he has to beat." },
        ],
        do: 'Tap Mystical Elf, then Set.',
    },
    { id: 'zone-set', turn: 3, want: { place: 'monster' }, do: 'Tap a glowing zone.' },
    { id: 'end-3', turn: 3, want: { to: 'EP' }, do: 'Tap EP to end your turn.' },
    {
        id: 'equip', turn: 5, want: { verb: 'activate', code: C.pendant },
        say: [
            { text: "Joey attacked with 1800 ATK into 2000 DEF. Mystical Elf held, and he lost the difference: 200.", at: LP_OPP },
            { text: "Gearfried and La Jinn both have 1800 ATK. If they fought now, both would be destroyed.", at: card(C.gearfried) },
            { text: "Black Pendant is an Equip Spell. It stays on a monster and gives it 500 more ATK.", at: card(C.pendant) },
        ],
        do: 'Tap Black Pendant, then Activate.',
    },
    { id: 'zone-equip', turn: 5, want: { place: 'spell' }, do: 'Tap a glowing zone.' },
    { id: 'equip-to', turn: 5, want: { pick: C.laJinn }, do: 'Tap La Jinn to equip it.' },
    {
        id: 'set-bug', turn: 5, phase: 'M1', want: { verb: 'set', code: C.bug },
        say: [{ text: "Man-Eater Bug looks weak, but it has a FLIP effect: when it's turned face-up, it destroys a monster. Let's leave it for Joey to find.", at: card(C.bug) }],
        do: 'Tap Man-Eater Bug, then Set.',
    },
    { id: 'zone-bug', turn: 5, want: { place: 'monster' }, do: 'Tap a glowing zone.' },
    {
        id: 'set-jammer', turn: 5, phase: 'M1', want: { verb: 'set-spell', code: C.jammer },
        say: [{ text: "One more Trap. Magic Jammer stops a Spell Card, for the price of a card from your hand. You'll see!", at: card(C.jammer) }],
        do: 'Tap Magic Jammer, then Set.',
    },
    { id: 'battle-5', turn: 5, phase: 'M1', want: { to: 'BP' }, do: 'Time to fight. Tap BP.' },
    {
        id: 'attack', turn: 5, want: { verb: 'attack', code: C.laJinn },
        say: [{ text: "La Jinn has 2300 ATK now, against 1800. The weaker monster is destroyed, and its owner loses the difference.", at: card(C.gearfried) }],
        do: 'Tap La Jinn, then Attack.',
    },
    { id: 'attack-what', turn: 5, want: { pick: C.gearfried }, do: 'Tap Gearfried, the monster to attack.' },
    { id: 'end-5', turn: 5, phase: 'BP', want: { to: 'EP' }, say: [{ text: "Gearfried is gone, and Joey lost 500 more. Let's see what he does." }], do: 'Tap EP to end your turn.' },
    {
        id: 'chain', turn: 6, want: { use: C.jammer },
        say: [
            { text: "Joey played Fissure! It destroys your face-up monster with the lowest ATK: Mystical Elf.", at: card(C.elf) },
            { text: "You can answer a card with one of your own. That's a Chain, and the last card played works first. Magic Jammer will stop Fissure before it does anything!", at: card(C.jammer) },
        ],
        do: 'Tap Magic Jammer, then Activate.',
    },
    { id: 'discard', turn: 6, want: { pick: C.imp }, do: "Here's the price: a card from your hand. Choose Feral Imp, we don't need it." },
    {
        id: 'flip', turn: 6, want: { pick: C.ox, side: 'opp' },
        say: [{ text: "He attacked the face-down card, and it was Man-Eater Bug! Its text says FLIP: that works when it's turned face-up, even if it loses the battle." }],
        do: 'Choose Battle Ox to destroy it.',
    },
    {
        id: 'tribute', turn: 7, want: { verb: 'summon', code: C.skull },
        say: [
            { text: "Joey's field is empty, and he has 5500 Life Points left. We can finish this now.", at: LP_OPP },
            { text: "Look at the stars on Summoned Skull: 6. Every monster you've summoned so far had 4 or fewer, and those are free.", at: card(C.skull) },
            { text: "With 5 or 6 stars, one of your own monsters has to give up its place first. That's a Tribute. With 7 or more, it takes two." },
        ],
        do: 'Tap Summoned Skull, then Tribute Summon.',
    },
    { id: 'tribute-what', turn: 7, want: { pick: C.elf }, do: 'Mystical Elf has done her part. Tap her as the Tribute.' },
    { id: 'zone-skull', turn: 7, want: { place: 'monster' }, do: 'Tap a glowing zone.' },
    {
        id: 'fusion', turn: 7, want: { verb: 'activate', code: C.polymerization },
        say: [
            { text: "2500 ATK! And there's one more kind of summon. Fusion Monsters wait in your Extra Deck, apart from your other cards.", at: '[data-pile="me:extra"]' },
            { text: "Polymerization joins the right monsters, from your hand or field, into one. We have Summoned Skull and Red-Eyes Black Dragon!", at: card(C.polymerization) },
        ],
        do: 'Tap Polymerization, then Activate.',
    },
    { id: 'zone-fusion', turn: 7, want: { place: 'spell' }, do: 'Tap a glowing zone.' },
    { id: 'fusion-what', turn: 7, want: { pick: C.blackSkull }, do: 'Choose Black Skull Dragon.' },
    { id: 'fusion-skull', turn: 7, want: { pick: C.skull }, do: 'Choose Summoned Skull.' },
    { id: 'fusion-red-eyes', turn: 7, want: { pick: C.redEyes }, do: 'And Red-Eyes Black Dragon.' },
    { id: 'stand', turn: 7, want: { stand: true }, do: 'Attack Position, so it can fight this turn.' },
    { id: 'battle-7', turn: 7, phase: 'M1', want: { to: 'BP' }, say: [{ text: "Black Skull Dragon, 3200 ATK! Joey has nothing to stop it.", at: card(C.blackSkull) }], do: 'Tap BP for the last battle.' },
    { id: 'finish-1', turn: 7, want: { verb: 'attack-direct', code: C.blackSkull }, do: 'Tap Black Skull Dragon, then Attack directly.' },
    { id: 'finish-2', turn: 7, want: { verb: 'attack-direct', code: C.laJinn }, say: [{ text: "2300 left, and La Jinn has exactly 2300 ATK. Believe in the Heart of the Cards!", at: LP_OPP }], do: 'Tap La Jinn, then Attack directly.' },
];

/** The question with only the step's choice left in it, or null when it isn't what the step is about. */
function narrowed(p: DuelPrompt, view: DuelView, step: LessonStep): DuelPrompt | null {
    const w = step.want;
    if (step.turn !== view.turn || (step.phase && step.phase !== view.phase)) return null;
    if (p.kind === 'actions') {
        const actions = 'verb' in w ? p.actions.filter((a) => a.verb === w.verb && a.code === w.code).slice(0, 1) : [];
        const next = 'to' in w ? p.next.filter((n) => n.to === w.to) : [];
        return actions.length || next.length ? { ...p, actions, next } : null;
    }
    if (p.kind === 'chain' && 'use' in w) {
        const options = p.options.filter((o) => o.code === w.use);
        return options.length ? { ...p, options, pass: null, forced: true, quiet: false } : null;
    }
    if (p.kind === 'cards' && 'pick' in w) {
        const cards = p.cards.filter((c) => c.code === w.pick && (!w.side || c.side === w.side));
        return cards.length ? { ...p, cards: cards.slice(0, 1), cancel: false } : null;
    }
    if (p.kind === 'place' && 'place' in w) return p.zones.some((z) => z.zone === w.place) ? p : null;
    if (p.kind === 'position' && 'stand' in w) return { ...p, options: p.options.slice(0, 1) };
    return null;
}

/** Where the player is in the lesson: the step, and the question as they get to see it. Null: nothing to teach here (pass it, or let it be). */
export function lesson(prompt: DuelPrompt, view: DuelView): { step: LessonStep; prompt: DuelPrompt } | null {
    for (const step of LESSON) {
        const p = narrowed(prompt, view, step);
        if (p) return { step, prompt: p };
    }
    return null;
}
