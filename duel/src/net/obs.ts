import {
    OcgLocation as L, OcgMessageType as M, OcgPosition as P, OcgQueryFlags as Q, OcgResponseType as R, SelectBattleCMDAction as B, SelectIdleCMDAction as I,
    type OcgMessage, type OcgResponse,
} from 'ocgcore-wasm';
import type { DuelCardView, DuelView } from '@ygo/shared';
import type { DuelSession, Team } from '../session';
import { sees } from '../shadow';
import { announceCard, declarable } from './announce';
import { cardRows } from './data';
import { EVENT_KINDS, EventLog, type MemEvent } from './events';
import type { FeatureTable } from './data';

/*
 * The env: an engine question, as one player sees it, to what the net reads (cards as tokens, the
 * state as a global vector, each legal option as a vector pointing at its card), and the net's pick
 * back to an answer. A question that picks several cards is asked as a run of single picks
 * (`Pending`), each a decision of its own, until the pick is complete.
 *
 * Level sums (SELECT_SUM) are a run of single picks too, each card offered only while the sum can
 * still be made with it. Declaring a Type, Attribute or number picks among the legal values (a run
 * when the card asks for several); declaring a card name picks among the names the player knows of
 * (the rival's cards seen so far, its own deck) that the card's filter allows.
 * Left to the app's plain heuristic, not recorded: zones, counters, sorting, and very large sums.
 */

// ---- layout (also written to data/spec.json for the learner) ---------------------------------

export const T_MAX = 192;
/** The memory of earlier turns: at most this many of the latest events the player saw, as tokens of their own. */
export const EVENTS_MAX = 32;
export const O_MAX = 64;

/** Token (a card on the board or in a pile) features, besides the card's own. */
const TOK_LOCS = [L.HAND, L.MZONE, L.SZONE, 'fzone', 'pzone', L.GRAVE, L.REMOVED, L.EXTRA, L.DECK, L.OVERLAY, 'asking', 'declare', 'event'] as const;
/**
 * A field card's own story (events.ts CardStory): arrived this turn, turns on the field (/6), attacked this turn, its
 * activations this turn (/2) and since it arrived (/3). Just before the last feature ("picked"); nets from before
 * them read tokens without these columns (policy.ts drops them, learner/shards.py adds zeros to older shards).
 */
export const TOK_OBJ = 5;
/**
 * Links: a card on the field or in a pile and the events of the memory about it (since it last came out of the hand or
 * a Deck) share a tag, one-hot here, so the net can tie what a card did to the card itself. Tags mean nothing else: each
 * observation hands them out afresh, in an order of no meaning. After the story, before "picked"; older nets read
 * tokens without them (each newer block of columns sits just before "picked": an older token is a newer one's first
 * columns and its last).
 */
export const TOK_LINK = 12;
/**
 * A hand card's history (events.ts HandWatch): a rival's card known to be there (shown by a search, a look at the hand,
 * or seen going back there face up), its own card the rival knows, turns since it was known (/6), cards the hand gave up
 * unseen since (/2: it may be gone), and the card's turns in the hand at the least (/6; the rival's cards). A known rival
 * card's token carries its code (older nets see it hidden: policy.ts). Just before "picked", like the blocks before it.
 */
export const TOK_HAND = 5;
/** Where the story's columns start. */
export const TOK_OBJ_AT = 2 + TOK_LOCS.length + 15 + EVENT_KINDS.length + 2 - 1;
export const TOK_LINK_AT = TOK_OBJ_AT + TOK_OBJ;
export const TOK_HAND_AT = TOK_LINK_AT + TOK_LINK;
/**
 * What is happening now: the monster attacking, the one attacked, the chain's last link (what a response answers) and
 * whether its player is oneself, an event's place in the order seen (1: the latest) and whether it is the latest. Until
 * this block the net saw who had attacked this turn, but not that an attack was under way, nor on what. Just before
 * "picked", like the blocks before it.
 */
export const TOK_NOW = 6;
export const TOK_NOW_AT = TOK_HAND_AT + TOK_HAND;
export const D_TOK = TOK_NOW_AT + TOK_NOW + 1;
/** Question kinds (global one-hot). */
const KINDS = ['idle', 'battle', 'chain', 'card', 'tribute', 'unselect', 'effectyn', 'yesno', 'option', 'position', 'sum', 'race', 'attrib', 'number', 'declare'] as const;
type Kind = (typeof KINDS)[number];
const PHASES = ['DP', 'SP', 'M1', 'BP', 'M2', 'EP'] as const;
const HINT_KINDS = ['harm', 'help', 'cost', 'attack', 'other'] as const;
/**
 * The same for the state (its last block; nets from before it read the columns before): the attack under way (mine, the
 * rival's, direct, in the damage step, its ATK over what it meets, the Life Points it stands to cost me and the rival,
 * whether that ends the duel), the engine's timing for a chance to respond (its TIMING_* bits), the last summon or Set,
 * whether the last play was mine, and what exactly a pick is for (the engine's HINTMSG codes, or a card's own words).
 */
const TIMING_BITS = 26, HINT_FROM = 500, HINT_CODES = 86;
export const GLOB_NOW = 8 + TIMING_BITS + 6 + HINT_CODES + 1;
export const D_GLOB = 29 + KINDS.length + PHASES.length + HINT_KINDS.length + GLOB_NOW;
/** Option kinds. */
const OPT = ['summon', 'spsummon', 'repos', 'mset', 'sset', 'activate', 'to_bp', 'to_ep', 'attack', 'battle_activate', 'to_m2', 'chain', 'pass', 'pick', 'finish', 'unpick', 'yes', 'no', 'option', 'pos_fu_atk', 'pos_fd_atk', 'pos_fu_def', 'pos_fd_def', 'race', 'attrib', 'number', 'declare'] as const;
type OptKind = (typeof OPT)[number];
/** A declared value (a Type's or Attribute's bit, a number below 32), one-hot after the option kind and its text. */
const VALUES = 32;
export const D_OPT = OPT.length + 8 + 4 + VALUES + 3;
/** Above this many cards, a level sum goes to the heuristic (checking a pick is exponential in it). */
const SUM_CAP = 10;

export const SPEC = { T_MAX, O_MAX, D_TOK, D_GLOB, D_OPT, KINDS, OPT, TOK_LOCS: TOK_LOCS.map(String), EVENT_KINDS: [...EVENT_KINDS], EVENTS_MAX, TOK_OBJ, TOK_OBJ_AT, TOK_LINK, TOK_LINK_AT, TOK_HAND, TOK_HAND_AT, TOK_NOW, TOK_NOW_AT, GLOB_NOW };

const HARM_HINTS = new Set([502, 503, 504, 505, 507, 515, 520, 528, 575, 579]);
const HELP_HINTS = new Set([506, 508, 509, 510, 514, 518, 522, 523, 527]);
const COST_HINTS = new Set([500, 501, 531]);
const HINT_ATTACK_TARGET = 549;

// ---- what one decision looks like -------------------------------------------------------------

/** One decision's input, ready to batch: tokens by their feature-table row and their own features. */
export interface Obs {
    nTok: number;
    tokRow: Int32Array; // [nTok] row in the feature table (0: hidden)
    tokDyn: Float32Array; // [nTok * D_TOK]
    glob: Float32Array; // [D_GLOB]
    nOpt: number;
    optFeat: Float32Array; // [nOpt * D_OPT]
    optPtr: Int32Array; // [nOpt] token index, or -1 for none
    ctxPtr: number; // the card the question is about (asking), or -1
    /** [nTok] what a rival's hidden card (hand, face-down on the field) really is: its feature-table row, else 0. A training
     * target only (the net never sees it): the learner's guess of the rival's hidden cards. */
    tokTrue?: Int32Array;
    /** [2 * DECK_TOP] the next cards each Main Deck will give, the next draw first: the player's own, then the rival's
     * (feature-table rows, 0: none). Read from the engine as it is at the decision (after any shuffle). For the oracle
     * critic only (learner/train.py oracle_critic): the net never sees it. */
    deckTop?: Int32Array;
}

/** A question being answered as a run of picks: the picks so far. */
export interface Pending {
    m: OcgMessage;
    picked: number[];
}

/** One option: its answer (for a full answer) or the pick it makes in a run. */
export type Option = {
    kind: OptKind; ptr: Loc | null; desc?: bigint; code?: number; direct?: boolean; answer?: OcgResponse; pick?: number;
    /** A declared value: its one-hot slot, its size (numbers), how many known cards of mine / the rival's have it. */
    value?: number; size?: number; mine?: number; theirs?: number;
};
type Loc = { controller: number; location: number; sequence: number; code?: number; position?: number; overlay_sequence?: number };

/** Whether the net answers this question (else the heuristic does). */
export function netAnswers(m: OcgMessage): boolean {
    switch (m.type) {
        case M.SELECT_IDLECMD: case M.SELECT_BATTLECMD: case M.SELECT_CHAIN: case M.SELECT_CARD: case M.SELECT_TRIBUTE:
        case M.SELECT_EFFECTYN: case M.SELECT_YESNO: case M.SELECT_OPTION: case M.SELECT_POSITION:
            return true;
        case M.SELECT_UNSELECT_CARD:
            return m.select_cards.length > 0 || m.can_finish;
        case M.SELECT_SUM:
            return m.selects.length <= SUM_CAP;
        case M.ANNOUNCE_RACE: case M.ANNOUNCE_ATTRIB: case M.ANNOUNCE_NUMBER: case M.ANNOUNCE_CARD:
            return true;
        default:
            return false;
    }
}

const kindOf = (m: OcgMessage): Kind => {
    switch (m.type) {
        case M.SELECT_IDLECMD: return 'idle';
        case M.SELECT_BATTLECMD: return 'battle';
        case M.SELECT_CHAIN: return 'chain';
        case M.SELECT_CARD: return 'card';
        case M.SELECT_TRIBUTE: return 'tribute';
        case M.SELECT_UNSELECT_CARD: return 'unselect';
        case M.SELECT_EFFECTYN: return 'effectyn';
        case M.SELECT_YESNO: return 'yesno';
        case M.SELECT_OPTION: return 'option';
        case M.SELECT_SUM: return 'sum';
        case M.ANNOUNCE_RACE: return 'race';
        case M.ANNOUNCE_ATTRIB: return 'attrib';
        case M.ANNOUNCE_NUMBER: return 'number';
        case M.ANNOUNCE_CARD: return 'declare';
        default: return 'position';
    }
};

/** Per-player memory the env keeps across a duel's decisions. */
export interface PlayerMemory {
    /** Idle actions this turn (to stop a loop of free actions). */
    idleActions: number;
    turn: number;
    /** The monster that just declared an attack (for picking its target). */
    attacker: Loc | null;
    /**
     * Against going round in circles (a greedy net faced with the same question answers the same, for good): the turn
     * these are of; the open question as it stood; the action last taken from it; the actions that led straight back to
     * it with nothing done (an attack declared, its Tribute then refused: Panther Warrior), not offered again until
     * something happens; and how often each card's optional effects were used this turn (two Manticores of Darkness
     * bring each other back all End Phase long). Replaced, never changed in place: copies of the memory share them.
     */
    loop: { turn: number; state: string; last: { key: string; state: string } | null; dead: readonly string[]; uses: Readonly<Record<number, number>> };
}
export const newMemory = (): PlayerMemory => ({ idleActions: 0, turn: -1, attacker: null, loop: { turn: -1, state: '', last: null, dead: [], uses: {} } });
/** After this many actions in one Main Phase turn, only moving on is offered. */
const IDLE_CAP = 40;
/** After this many uses of one card name's optional effects in a turn, only declining is offered. */
const USE_CAP = 10;
const actionKey = (o: Option) => `${o.kind}:${o.ptr?.code ?? 0}:${o.ptr?.controller}:${o.ptr?.location}:${o.ptr?.sequence}:${o.desc ?? ''}`;

/** Keeps `mem.loop` up with the question now asked (asking twice about the same one changes nothing). */
function watchLoop(m: OcgMessage, mem: PlayerMemory, view: DuelView, seen: number): void {
    if (mem.loop.turn !== view.turn) mem.loop = { turn: view.turn, state: '', last: null, dead: [], uses: {} };
    if (m.type !== M.SELECT_IDLECMD && m.type !== M.SELECT_BATTLECMD) return;
    const state = `${seen}|${view.me.lp}|${view.opp.lp}|${JSON.stringify(m, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v))}`;
    const { last, dead } = mem.loop;
    mem.loop = { ...mem.loop, state, last: null, dead: last?.state === state ? [...dead, last.key] : state === mem.loop.state ? dead : [] };
}

/** The options without those that only go round in circles (PlayerMemory.loop); all of them if nothing else is left. */
function withoutLoops(m: OcgMessage, options: Option[], mem: PlayerMemory): Option[] {
    const { dead, uses } = mem.loop;
    const spent = (o: Option) => (o.kind === 'chain' || o.kind === 'battle_activate' || (o.kind === 'yes' && m.type === M.SELECT_EFFECTYN)) && (uses[o.ptr?.code ?? 0] ?? 0) >= USE_CAP;
    const left = options.filter((o) => !spent(o) && !dead.includes(actionKey(o)));
    return left.length ? left : options;
}

/** How many Tributes a monster can count as. */
const tributes = (param: number) => Math.max(param & 0xffff, 1);

// ---- building it -----------------------------------------------------------------------------

type SumMsg = Extract<OcgMessage, { type: M.SELECT_SUM }>;
/** Whether a level sum can be made from the amounts `chosen` (the must cards' included) plus some of `rest`. */
/** A card's amounts: the low half, and the high half when it has a second (a level it can also count as). */
const amountsOf = (a: number) => (a >>> 16 ? [a & 0xffff, a >>> 16] : [a & 0xffff]);
/**
 * A level sum in one pass over the subsets of the cards left (at most 2^SUM_CAP, each with at most 256
 * ways to count dual amounts): which of `rest` can still be in a pick that makes the sum with `chosen`,
 * and whether `chosen` makes it as it is. Exactly the sum, or (select_max set) at least it with no card
 * to spare; min..max cards in all, as the app's sumPick counts them.
 */
function sumOptions(m: SumMsg, chosen: number[], rest: number[]): { can: boolean[]; done: boolean } {
    const atLeast = m.select_max !== 0, target = m.amount, n = rest.length;
    const lo = Math.max(m.min || 1, chosen.length), hi = Math.min(m.max || chosen.length + n, chosen.length + n);
    const fits = (vals: number[]) => {
        const sum = vals.reduce((a, b) => a + b, 0);
        return atLeast ? sum >= target && vals.every((v) => sum - v < target) : sum === target;
    };
    const can = new Array<boolean>(n).fill(false);
    let done = false;
    for (let mask = 0; mask < 1 << n; mask++) {
        let count = chosen.length;
        for (let i = 0; i < n; i++) if (mask & (1 << i)) count++;
        if (count < lo || count > hi) continue;
        const lists = [...chosen, ...rest.filter((_, i) => mask & (1 << i))].map(amountsOf);
        const combos = lists.reduce((p, l) => p * l.length, 1);
        if (combos > 256) continue;
        let ok = false;
        for (let c = 0; c < combos && !ok; c++) {
            let k = c;
            const vals = lists.map((l) => { const v = l[k % l.length]!; k = Math.floor(k / l.length); return v; });
            ok = fits(vals);
        }
        if (!ok) continue;
        if (mask === 0) done = true;
        for (let i = 0; i < n; i++) if (mask & (1 << i)) can[i] = true;
    }
    return { can, done };
}

/** The cards a player knows of, by code with copies: the rival's seen so far, and its own deck list. */
function knownCodes(view: DuelView, duel: DuelSession, team: Team): { mine: Map<number, number>; theirs: Map<number, number> } {
    const theirs = new Map<number, number>(), mine = new Map<number, number>();
    const count = (into: Map<number, number>, codes: (number | undefined)[]) => {
        for (const c of codes) if (c) into.set(c, (into.get(c) ?? 0) + 1);
    };
    const o = view.opp;
    count(theirs, [...o.monsters, ...o.spells, o.field, ...o.pendulum, ...o.hand, ...o.grave, ...o.banished].map((c) => c?.code));
    const deck = duel.setup.decks[team];
    count(mine, [...deck.main, ...deck.extra]);
    return { mine, theirs };
}

/** How many of the known cards (with copies) have `bit` in their race or attribute. */
function withBit(known: Map<number, number>, field: 'race' | 'attribute', bit: bigint): number {
    const rows = cardRows();
    let n = 0;
    for (const [code, k] of known) {
        const row = rows[String(code)];
        if (row && BigInt(row[field]) & bit) n += k;
    }
    return n;
}

/** The legal options of a question (given the picks so far in a run). */
export function optionsOf(m: OcgMessage, pending: Pending | null, mem: PlayerMemory, view: DuelView, duel: DuelSession, team: Team): Option[] {
    const turn = view.turn;
    const picked = new Set(pending?.picked ?? []);
    switch (m.type) {
        case M.SELECT_IDLECMD: {
            const out: Option[] = [];
            if (mem.turn !== turn) Object.assign(mem, { turn, idleActions: 0 });
            const capped = mem.idleActions >= IDLE_CAP && (m.to_bp || m.to_ep);
            if (!capped) {
                m.summons.forEach((c, index) => out.push({ kind: 'summon', ptr: c, answer: { type: R.SELECT_IDLECMD, action: I.SELECT_SUMMON, index } }));
                m.special_summons.forEach((c, index) => out.push({ kind: 'spsummon', ptr: c, answer: { type: R.SELECT_IDLECMD, action: I.SELECT_SPECIAL_SUMMON, index } }));
                m.pos_changes.forEach((c, index) => out.push({ kind: 'repos', ptr: c, answer: { type: R.SELECT_IDLECMD, action: I.SELECT_POS_CHANGE, index } }));
                m.monster_sets.forEach((c, index) => out.push({ kind: 'mset', ptr: c, answer: { type: R.SELECT_IDLECMD, action: I.SELECT_MONSTER_SET, index } }));
                m.spell_sets.forEach((c, index) => out.push({ kind: 'sset', ptr: c, answer: { type: R.SELECT_IDLECMD, action: I.SELECT_SPELL_SET, index } }));
                m.activates.forEach((c, index) => out.push({ kind: 'activate', ptr: c, desc: c.description, answer: { type: R.SELECT_IDLECMD, action: I.SELECT_ACTIVATE, index } }));
            }
            if (m.to_bp) out.push({ kind: 'to_bp', ptr: null, answer: { type: R.SELECT_IDLECMD, action: I.TO_BP, index: null } });
            if (m.to_ep) out.push({ kind: 'to_ep', ptr: null, answer: { type: R.SELECT_IDLECMD, action: I.TO_EP, index: null } });
            return out;
        }
        case M.SELECT_BATTLECMD: {
            const out: Option[] = [];
            m.attacks.forEach((c, index) => out.push({ kind: 'attack', ptr: c, direct: c.can_direct, answer: { type: R.SELECT_BATTLECMD, action: B.SELECT_BATTLE, index } }));
            m.chains.forEach((c, index) => out.push({ kind: 'battle_activate', ptr: c, desc: c.description, answer: { type: R.SELECT_BATTLECMD, action: B.SELECT_CHAIN, index } }));
            if (m.to_m2) out.push({ kind: 'to_m2', ptr: null, answer: { type: R.SELECT_BATTLECMD, action: B.TO_M2, index: null } });
            if (m.to_ep) out.push({ kind: 'to_ep', ptr: null, answer: { type: R.SELECT_BATTLECMD, action: B.TO_EP, index: null } });
            return out;
        }
        case M.SELECT_CHAIN: {
            const out: Option[] = m.selects.map((c, index) => ({ kind: 'chain', ptr: c, desc: c.description, answer: { type: R.SELECT_CHAIN, index } }));
            if (!m.forced) out.push({ kind: 'pass', ptr: null, answer: { type: R.SELECT_CHAIN, index: null } });
            return out;
        }
        case M.SELECT_CARD: {
            const out: Option[] = [];
            m.selects.forEach((c, i) => { if (!picked.has(i)) out.push({ kind: 'pick', ptr: c, pick: i }); });
            if (picked.size >= Math.max(m.min, 1) || !out.length) out.push({ kind: 'finish', ptr: null, pick: -1 });
            return out;
        }
        case M.SELECT_TRIBUTE: {
            // A monster worth two Tributes (release_param 2) may count as one or two; the pick is
            // complete once the Tributes reach the minimum, with at most `max` monsters.
            const sum = [...picked].reduce((s, i) => s + tributes(m.selects[i]!.release_param), 0);
            const out: Option[] = [];
            if (sum < m.min && picked.size < m.max) m.selects.forEach((c, i) => { if (!picked.has(i)) out.push({ kind: 'pick', ptr: c, pick: i }); });
            if (sum >= m.min || !out.length) out.push({ kind: 'finish', ptr: null, pick: -1 });
            return out;
        }
        case M.SELECT_UNSELECT_CARD: {
            const out: Option[] = m.select_cards.map((c, index) => ({ kind: 'pick', ptr: c, answer: { type: R.SELECT_UNSELECT_CARD, index } }));
            if (m.can_finish) out.push({ kind: 'finish', ptr: null, answer: { type: R.SELECT_UNSELECT_CARD, index: null } });
            return out;
        }
        case M.SELECT_EFFECTYN:
            return [
                { kind: 'yes', ptr: m, desc: m.description, answer: { type: R.SELECT_EFFECTYN, yes: true } },
                { kind: 'no', ptr: m, desc: m.description, answer: { type: R.SELECT_EFFECTYN, yes: false } },
            ];
        case M.SELECT_YESNO:
            return [
                { kind: 'yes', ptr: null, desc: m.description, answer: { type: R.SELECT_YESNO, yes: true } },
                { kind: 'no', ptr: null, desc: m.description, answer: { type: R.SELECT_YESNO, yes: false } },
            ];
        case M.SELECT_OPTION:
            return m.options.map((desc, index) => ({ kind: 'option', ptr: null, desc, answer: { type: R.SELECT_OPTION, index } }));
        case M.SELECT_POSITION: {
            const kinds: [number, OptKind][] = [[P.FACEUP_ATTACK, 'pos_fu_atk'], [P.FACEDOWN_ATTACK, 'pos_fd_atk'], [P.FACEUP_DEFENSE, 'pos_fu_def'], [P.FACEDOWN_DEFENSE, 'pos_fd_def']];
            return kinds.filter(([p]) => m.positions & p).map(([position, kind]) => ({ kind, ptr: null, answer: { type: R.SELECT_POSITION, position: position as P } }));
        }
        case M.SELECT_SUM: {
            // Each card offered only while the sum can still be made with it; finishing once it is made.
            const free = m.selects.map((c) => c.amount);
            const chosen = [...m.selects_must.map((c) => c.amount), ...[...picked].map((i) => free[i]!)];
            const rest = free.map((_, i) => i).filter((i) => !picked.has(i));
            const out: Option[] = [];
            const { can, done } = sumOptions(m, chosen, rest.map((i) => free[i]!));
            rest.forEach((i, k) => { if (can[k]) out.push({ kind: 'pick', ptr: m.selects[i]!, pick: i }); });
            if (done || !out.length) out.push({ kind: 'finish', ptr: null, pick: -1 });
            return out;
        }
        case M.ANNOUNCE_RACE:
        case M.ANNOUNCE_ATTRIB: {
            const race = m.type === M.ANNOUNCE_RACE;
            const field = race ? 'race' : 'attribute';
            const known = knownCodes(view, duel, team);
            const out: Option[] = [];
            for (let i = 0; i < (race ? 32 : 8); i++) {
                const bit = 1n << BigInt(i);
                if (!(BigInt(m.available) & bit) || picked.has(i)) continue;
                out.push({ kind: race ? 'race' : 'attrib', ptr: null, pick: i, value: i, mine: withBit(known.mine, field, bit), theirs: withBit(known.theirs, field, bit) });
            }
            return out;
        }
        case M.ANNOUNCE_NUMBER:
            return m.options.map((v, index) => ({ kind: 'number', ptr: null, value: Number(v) < VALUES ? Number(v) : undefined, size: Number(v), answer: { type: R.ANNOUNCE_NUMBER, value: index } }));
        case M.ANNOUNCE_CARD: {
            // The names it knows of that the filter allows: the rival's seen cards first, then its own deck's.
            const opcodes = m.opcodes.map((o) => BigInt(o));
            const known = knownCodes(view, duel, team);
            const codes = [...new Set([...known.theirs.keys(), ...known.mine.keys()])].filter((c) => declarable(c, opcodes));
            if (!codes.length) codes.push((announceCard(m, duel, team, Math.random) as { card: number }).card);
            return codes.slice(0, O_MAX).map((code) => ({ kind: 'declare', ptr: null, code, mine: known.mine.get(code) ?? 0, theirs: known.theirs.get(code) ?? 0, answer: { type: R.ANNOUNCE_CARD, card: code } }));
        }
        default:
            return [];
    }
}

/** The card a question is about, beyond its options: the effect asking (yes/no), the monster being placed, the attacker. */
function askingCode(m: OcgMessage, mem: PlayerMemory): { code: number; loc: Loc | null } | null {
    switch (m.type) {
        case M.SELECT_EFFECTYN: return { code: m.code, loc: m };
        case M.SELECT_YESNO: return Number(m.description >> 20n) ? { code: Number(m.description >> 20n), loc: null } : null;
        case M.SELECT_OPTION: return m.options.length && Number(m.options[0]! >> 20n) ? { code: Number(m.options[0]! >> 20n), loc: null } : null;
        case M.SELECT_POSITION: return { code: m.code, loc: null };
        case M.SELECT_CARD: return mem.attacker ? { code: mem.attacker.code ?? 0, loc: mem.attacker } : null;
        default: return null;
    }
}

class TokenList {
    rows: number[] = [];
    dyn: number[][] = [];
    private at = new Map<string, number>();
    constructor(private readonly table: FeatureTable) {}
    static key(controller: number, location: number, sequence: number, overlay = 0) {
        return `${controller}:${location}:${sequence}:${overlay}`;
    }
    byKey(key: string): number {
        return this.at.get(key) ?? -1;
    }
    find(l: Loc): number {
        return this.at.get(TokenList.key(l.controller, l.location, l.sequence, l.overlay_sequence ?? 0)) ?? -1;
    }
    findCode(code: number): number {
        const i = this.rows.indexOf(this.table.rowOf(code));
        return code && i >= 0 ? i : -1;
    }
    add(code: number, dyn: number[], key?: string): number {
        if (this.rows.length >= T_MAX) return -1;
        this.rows.push(this.table.rowOf(code));
        this.dyn.push(dyn);
        if (key) this.at.set(key, this.rows.length - 1);
        return this.rows.length - 1;
    }
    get full() {
        return this.rows.length >= T_MAX;
    }
}

/** A token's own features: whose, where, how it lies, its stats now. */
/** A stat the engine reports as "?" (a monster whose ATK an effect sets, before it does) comes through as a huge number: unknown, not a million. */
const stat = (v: number | undefined) => (v === undefined || v < 0 || v > 100_000 ? undefined : v);

function tokDyn(mine: boolean, loc: (typeof TOK_LOCS)[number], card: DuelCardView | null, extra: { seq?: number; recency?: number; chainLink?: number; targeted?: boolean; picked?: boolean; code?: number; event?: { kind: MemEvent['kind']; ago: number; amount?: number }; story?: number[] | null; hand?: number[] } = {}): number[] {
    const d = new Array<number>(D_TOK).fill(0);
    d[0] = mine ? 1 : 0;
    d[1] = mine ? 0 : 1;
    d[2 + TOK_LOCS.indexOf(loc)] = 1;
    let o = 2 + TOK_LOCS.length;
    const hidden = !card || !card.code;
    if (card) card = { ...card, atk: stat(card.atk), def: stat(card.def), baseAtk: stat(card.baseAtk), baseDef: stat(card.baseDef) };
    d[o++] = card?.faceUp ? 1 : 0;
    d[o++] = card?.defense ? 1 : 0;
    d[o++] = hidden && !extra.code ? 1 : 0;
    d[o++] = card?.atk !== undefined ? card.atk / 4000 : 0;
    d[o++] = card?.def !== undefined ? card.def / 4000 : 0;
    d[o++] = card?.atk !== undefined && card.baseAtk !== undefined ? (card.atk - card.baseAtk) / 2000 : 0;
    d[o++] = card?.def !== undefined && card.baseDef !== undefined ? (card.def - card.baseDef) / 2000 : 0;
    d[o++] = (extra.seq ?? 0) / 5;
    d[o++] = card?.negated ? 1 : 0;
    d[o++] = Math.min((card?.counters ?? 0) / 5, 1);
    d[o++] = Math.min((card?.by?.length ?? 0) / 3, 1);
    d[o++] = extra.recency !== undefined ? Math.min(extra.recency / 10, 1) : 0;
    d[o++] = extra.chainLink !== undefined ? extra.chainLink / 5 : 0;
    d[o++] = extra.targeted ? 1 : 0;
    // An event (the memory of earlier turns): its kind, how many turns ago, its Life Points.
    if (extra.event) d[o + EVENT_KINDS.indexOf(extra.event.kind)] = 1;
    o += EVENT_KINDS.length;
    d[o++] = extra.event ? Math.min(extra.event.ago / 4, 2) : 0;
    d[o++] = extra.event?.amount ? Math.min(extra.event.amount / 4000, 2) : 0;
    for (let k = 0; k < TOK_OBJ; k++) d[o++] = extra.story?.[k] ?? 0;
    o += TOK_LINK; // Links: set once all the tokens are in (see observe).
    for (let k = 0; k < TOK_HAND; k++) d[o++] = extra.hand?.[k] ?? 0;
    o += TOK_NOW; // What is happening now: set once all the tokens are in (see observe).
    // Last: picked (marked after the token is made, at D_TOK - 1).
    d[o++] = extra.picked ? 1 : 0;
    if (o !== D_TOK) throw new Error(`Token layout is off: ${o} != ${D_TOK}`);
    return d;
}

const GRAVE_CAP = 20, BANISH_CAP = 12;

/** A string's FNV-1a hash (the links' order of no meaning). */
function hash(s: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    return h >>> 0;
}

/** The board as one player sees it, as tokens. */
function boardTokens(view: DuelView, toks: TokenList, team: Team, picked: Set<string>, story: (uid: string) => number[] | null = () => null, objects?: { key: (uid: string) => string; at: Map<string, number> },
    hands?: ReturnType<EventLog['handView']>, eye?: Map<string, number>) {
    const targets = new Set(view.chain.flatMap((c) => c.targets ?? []));
    const chainOf = new Map(view.chain.map((c, i) => [c.uid ?? '', i + 1]));
    for (const side of ['me', 'opp'] as const) {
        const s = view[side];
        const mine = side === 'me';
        const t = mine ? team : 1 - team;
        const put = (card: DuelCardView | null, loc: (typeof TOK_LOCS)[number], location: number, seq: number, extra: Parameters<typeof tokDyn>[3] = {}, code = (card?.code || eye?.get(`${location}:${seq}`)) ?? 0) => {
            if (!card) return;
            const i = toks.add(code, tokDyn(mine, loc, card, { seq, chainLink: chainOf.get(card.uid), targeted: targets.has(card.uid), picked: picked.has(card.uid), ...extra }), TokenList.key(t, location, seq));
            // Cards a player can follow as objects: on the field, and face-up in the piles.
            if (i >= 0 && objects && card.uid && loc !== L.HAND && loc !== L.EXTRA && (loc !== L.REMOVED || card.faceUp)) objects.at.set(objects.key(card.uid), i);
        };
        s.monsters.forEach((c, i) => c && put(c, L.MZONE, L.MZONE, i, { story: story(c.uid) }));
        s.spells.forEach((c, i) => c && put(c, L.SZONE, L.SZONE, i, { story: story(c.uid) }));
        if (s.field) put(s.field, 'fzone', L.SZONE, 5, { story: story(s.field.uid) });
        s.pendulum.forEach((c, i) => c && put(c, 'pzone', L.SZONE, 6 + i, { story: story(c.uid) }));
        if (mine) {
            // Its own cards the rival knows (each known card marks one copy).
            const left = [...(hands?.mine ?? [])];
            s.hand.forEach((c, i) => {
                const j = c?.code ? left.findIndex((k) => k.code === c.code) : -1;
                const k = j >= 0 ? left.splice(j, 1)[0]! : null;
                put(c, L.HAND, L.HAND, i, k ? { hand: [0, 1, Math.min((view.turn - k.since) / 6, 1), Math.min(k.unseen / 2, 1), 0] } : {});
            });
        } else s.hand.forEach((c, i) => put(c, L.HAND, L.HAND, i, { hand: hands?.opp[i]?.f }, hands?.opp[i]?.code || c?.code || 0));
        const g = s.grave.length;
        s.grave.forEach((c, i) => { if (g - i <= GRAVE_CAP) put(c, L.GRAVE, L.GRAVE, i, { recency: g - 1 - i }); });
        const b = s.banished.length;
        s.banished.forEach((c, i) => { if (b - i <= BANISH_CAP) put(c, L.REMOVED, L.REMOVED, i, { recency: b - 1 - i }); });
        s.extraCards?.forEach((c, i) => put(c, L.EXTRA, L.EXTRA, i));
    }
}

/** Where a question's card is, as a token location. */
const tokLocOf = (location: number, sequence: number): (typeof TOK_LOCS)[number] =>
    location & L.OVERLAY ? L.OVERLAY : location === L.SZONE ? (sequence === 5 ? 'fzone' : sequence >= 6 ? 'pzone' : L.SZONE) : ((TOK_LOCS as readonly unknown[]).includes(location) ? location : L.DECK) as (typeof TOK_LOCS)[number];

export interface Built {
    obs: Obs;
    options: Option[];
}

type Queryable = { core: { duelQueryLocation(h: unknown, q: { flags: number; controller: number; location: number }): ({ code?: number } | null)[] }; handle: unknown };
const Q_CODE = Q.CODE as number;

function deckTokens(duel: DuelSession, toks: TokenList, team: Team) {
    const s = duel as unknown as Queryable;
    if (!s.handle) return;
    const copies = new Map<number, number>();
    for (const c of s.core.duelQueryLocation(s.handle, { flags: Q_CODE, controller: team, location: L.DECK })) if (c?.code) copies.set(c.code, (copies.get(c.code) ?? 0) + 1);
    for (const code of [...copies.keys()].sort((a, b) => a - b)) {
        if (toks.full) break;
        toks.add(code, tokDyn(true, L.DECK, { uid: '', code, faceUp: true, defense: false } as DuelCardView, { seq: copies.get(code)!, code }));
    }
}

/** How many of each Deck's next cards the oracle critic sees (Obs.deckTop). */
export const DECK_TOP = 10;

/**
 * The oracle critic's tokens for the Decks' next cards (learner/shards.py builds them from Obs.deckTop): [whose: own,
 * rival][depth] token features, in the Deck, how soon it comes in the recency slot ((depth + 1) / 10: the next draw 0.1).
 */
export function deckTopDyn(): number[][][] {
    const card = { uid: '', code: 1, faceUp: false, defense: false } as DuelCardView;
    return [true, false].map((mine) => Array.from({ length: DECK_TOP }, (_, d) => tokDyn(mine, L.DECK, card, { recency: d + 1 })));
}

/** Each Main Deck's next DECK_TOP cards (the engine's list ends with its top), the player's own first (Obs.deckTop). */
function deckTop(duel: DuelSession, team: Team, table: FeatureTable): Int32Array {
    const out = new Int32Array(2 * DECK_TOP);
    const s = duel as unknown as Queryable;
    if (!s.handle) return out;
    [team, 1 - team].forEach((t, side) => {
        const deck = s.core.duelQueryLocation(s.handle, { flags: Q_CODE, controller: t, location: L.DECK });
        for (let d = 0; d < DECK_TOP && d < deck.length; d++) {
            const code = deck[deck.length - 1 - d]?.code;
            if (code) out[side * DECK_TOP + d] = table.rowOf(code);
        }
    });
    return out;
}

/** The rival's hand and Set cards, for one who sees them (shadow.ts): read straight from the engine. A Set card by its place, `location:sequence`. */
function eyeOf(duel: DuelSession, team: Team): { hand: number[]; sets: Map<string, number> } {
    const s = duel as unknown as Queryable, sets = new Map<string, number>();
    if (!s.handle) return { hand: [], sets };
    const at = (location: number) => s.core.duelQueryLocation(s.handle, { flags: Q_CODE, controller: 1 - team, location }).map((c) => c?.code ?? 0);
    // (Only asked about a card the view hides, and only the rival's: a player's own always shows.)
    for (const location of [L.MZONE, L.SZONE]) at(location).forEach((code, seq) => code && sets.set(`${location}:${seq}`, code));
    return { hand: at(L.HAND), sets };
}

/** What the rival's hidden tokens really are (see Obs.tokTrue), read straight from the engine (no view: no side effects). */
function hiddenTruth(duel: DuelSession, toks: TokenList, team: Team, table: FeatureTable): Int32Array {
    const out = new Int32Array(toks.rows.length);
    const s = duel as unknown as Queryable;
    if (!s.handle) return out;
    const rival = 1 - team;
    for (const location of [L.MZONE, L.SZONE]) {
        s.core.duelQueryLocation(s.handle, { flags: Q_CODE, controller: rival, location }).forEach((c, seq) => {
            const i = c?.code ? toks.byKey(TokenList.key(rival, location, seq)) : -1;
            if (i >= 0 && toks.rows[i] === 0) out[i] = table.rowOf(c!.code!);
        });
    }
    // The hand, as a list (known cards sit on tokens of no particular place): a token showing a card that's really there
    // needs nothing; the others (hidden, or known but gone) take the hand's other cards, each its own place's where it can.
    const real = s.core.duelQueryLocation(s.handle, { flags: Q_CODE, controller: rival, location: L.HAND }).map((c) => c?.code ?? 0);
    const used = real.map(() => false);
    const open: [number, number][] = [];
    real.forEach((_, seq) => {
        const i = toks.byKey(TokenList.key(rival, L.HAND, seq));
        if (i < 0) return;
        if (toks.rows[i]) {
            const own = !used[seq] && real[seq] && table.rowOf(real[seq]!) === toks.rows[i] ? seq : real.findIndex((c, j) => !used[j] && c && table.rowOf(c) === toks.rows[i]);
            if (own >= 0) {
                used[own] = true;
                return;
            }
        }
        open.push([i, seq]);
    });
    const later: number[] = [];
    for (const [i, seq] of open) {
        if (!used[seq] && real[seq]) {
            used[seq] = true;
            out[i] = table.rowOf(real[seq]!);
        } else later.push(i);
    }
    for (const i of later) {
        const j = real.findIndex((c, k) => !used[k] && c);
        if (j < 0) break;
        used[j] = true;
        out[i] = table.rowOf(real[j]!);
    }
    return out;
}

/**
 * The attack under way as `team` sees it, and what it would do as things stand: the attacker's ATK over what it meets
 * (nothing: a direct attack), and the Life Points each player stands to lose. A face-down target's DEF isn't known to
 * the attacker: the margin is then 0 and nobody loses anything.
 */
function nowOf(log: EventLog | undefined, view: DuelView, team: Team, duel: DuelSession) {
    const b = log?.battle ?? null;
    const out = { battle: b, damageStep: (duel as unknown as { damageStep: boolean }).damageStep, margin: 0, loseMe: 0, loseOpp: 0 };
    if (!b) return out;
    const all = [...view.me.monsters, ...view.opp.monsters];
    const a = all.find((c) => c?.uid === b.attacker), t = b.target ? all.find((c) => c?.uid === b.target) : null;
    const atk = stat(a?.atk);
    // The attacker gone (or its ATK not known): no battle to foresee. So with the target gone.
    if (atk === undefined || (b.target && !t)) return out;
    const lose = (who: Team, n: number) => (who === team ? (out.loseMe = n) : (out.loseOpp = n));
    const defender = (1 - b.team) as Team;
    if (!t) {
        out.margin = atk;
        lose(defender, atk);
        return out;
    }
    // (One's own face-down monster: its printed DEF, which the view gives where it knows the card.)
    const meets = t.defense ? stat(t.def) ?? (t.code ? stat(cardRows()[String(t.code)]?.def) : undefined) : stat(t.atk);
    if (meets === undefined) return out;
    out.margin = atk - meets;
    if (out.margin < 0) lose(b.team, -out.margin);
    else if (!t.defense) lose(defender, out.margin);
    return out;
}

/** The observation and options of `team`'s question `m` (with a run's picks so far). */
export function observe(duel: DuelSession, team: Team, m: OcgMessage, pending: Pending | null, mem: PlayerMemory, table: FeatureTable, truth = false): Built {
    const view = duel.view(team);
    const toks = new TokenList(table);
    const log = EventLog.of(duel), turn = (duel as unknown as { turn: number }).turn;
    const objects = log ? { key: (uid: string) => log.objKey(team, uid), at: new Map<string, number>() } : undefined;
    const eye = sees(duel, team) ? eyeOf(duel, team) : null;
    let hands = log?.handView(team, view.me.hand.flatMap((c) => (c ? [{ uid: c.uid, code: c.code }] : [])), view.opp.hand.length, turn);
    // (To the net, as cards it was just shown.)
    if (hands && eye) hands = { ...hands, opp: hands.opp.map(({ f }, i) => ({ code: eye.hand[i] ?? 0, f: [1, 0, 0, 0, f[4] ?? 0] })) };
    boardTokens(view, toks, team, new Set(), (uid) => (log ? log.storyFeatures(uid, turn) : null), objects, hands, eye?.sets);
    watchLoop(m, mem, view, log?.count(team) ?? 0);
    const options = withoutLoops(m, optionsOf(m, pending, mem, view, duel, team), mem);
    // Every option's card gets a token (a card in the Deck being searched, a material under an Xyz).
    const tokenFor = (l: Loc | null): number => {
        if (!l) return -1;
        const found = toks.find(l);
        if (found >= 0) return found;
        const code = l.code ?? 0;
        const mine = l.controller === team;
        const card: DuelCardView = { uid: '', code, faceUp: !!(l.position && l.position & P.FACEUP), defense: !!(l.position && l.position & P.DEFENSE) };
        return toks.add(code, tokDyn(mine, tokLocOf(l.location, l.sequence), card, { seq: l.sequence, code }), TokenList.key(l.controller, l.location, l.sequence, l.overlay_sequence ?? 0));
    };
    const optPtr = new Int32Array(Math.min(options.length, O_MAX));
    if (options.length > O_MAX) options.length = O_MAX;
    options.forEach((o, i) => {
        // A declared name points at a card of that name the player can see, else at a token of its own.
        if (o.kind === 'declare' && o.code) {
            const seen = toks.findCode(o.code);
            optPtr[i] = seen >= 0 ? seen : toks.add(o.code, tokDyn(true, 'declare', { uid: '', code: o.code, faceUp: true, defense: false }, { code: o.code }));
        } else optPtr[i] = tokenFor(o.ptr);
    });
    // The card the question is about.
    const asking = askingCode(m, mem);
    let ctxPtr = -1;
    if (asking) {
        ctxPtr = asking.loc ? tokenFor({ ...asking.loc, code: asking.code }) : toks.findCode(asking.code);
        if (ctxPtr < 0 && asking.code) ctxPtr = toks.add(asking.code, tokDyn(true, 'asking', { uid: '', code: asking.code, faceUp: true, defense: false }, { code: asking.code }));
    }
    // Picks made so far in a run are marked on their tokens.
    if (pending && (m.type === M.SELECT_CARD || m.type === M.SELECT_TRIBUTE)) {
        for (const i of pending.picked) {
            const t = tokenFor(m.selects[i]!);
            if (t >= 0) toks.dyn[t]![D_TOK - 1] = 1;
        }
    }
    if (m.type === M.SELECT_SUM) {
        for (const c of [...m.selects_must, ...(pending?.picked ?? []).map((i) => m.selects[i]!)]) {
            const t = tokenFor(c);
            if (t >= 0) toks.dyn[t]![D_TOK - 1] = 1;
        }
    }
    if (m.type === M.SELECT_UNSELECT_CARD) {
        for (const c of m.unselect_cards) {
            const t = tokenFor(c);
            if (t >= 0) toks.dyn[t]![D_TOK - 1] = 1;
        }
    }

    // (Before the deck and memory tokens: the hidden ones are all board tokens.)
    const tokTrue = truth ? hiddenTruth(duel, toks, team, table) : undefined;
    const deckTopRows = truth ? deckTop(duel, team, table) : undefined;

    // What's left in the player's own Main Deck, as a player knows from its list: one token per card name, with
    // the copies left (in the `seq` slot), in passcode order so nothing of the deck's order shows.
    deckTokens(duel, toks, team);

    // The memory of earlier turns: the latest events the player saw, newest kept when tokens run short.
    // (`log`: the duel's EventLog, read above.)
    if (log) {
        const uidCode = new Map<string, number>();
        for (const side of [view.me, view.opp]) for (const c of [...side.monsters, ...side.grave]) if (c?.uid && c.code) uidCode.set(c.uid, c.code);
        const events = log.recent(team, EVENTS_MAX);
        const room = Math.max(0, T_MAX - toks.rows.length);
        const linked = new Map<string, number[]>();
        const shown = events.slice(Math.max(0, events.length - room));
        for (const [k, e] of shown.entries()) {
            const code = e.code || (e.uid ? uidCode.get(e.uid) ?? 0 : 0);
            const i = toks.add(code, tokDyn(e.mine, 'event', code ? { uid: '', code, faceUp: true, defense: false } : null, { code, event: { kind: e.kind, ago: view.turn - e.turn, amount: e.amount } }));
            if (i >= 0) {
                toks.dyn[i]![TOK_NOW_AT + 4] = 1 - (shown.length - 1 - k) / EVENTS_MAX;
                toks.dyn[i]![TOK_NOW_AT + 5] = k === shown.length - 1 ? 1 : 0;
            }
            if (i >= 0 && e.obj && objects?.at.has(e.obj)) linked.set(e.obj, [...(linked.get(e.obj) ?? []), i]);
        }
        // Tags for the cards with events, the latest TOK_LINK of them (by their last event), in an order of no meaning.
        const keys = [...linked.keys()].sort((a, b) => linked.get(b)!.at(-1)! - linked.get(a)!.at(-1)!).slice(0, TOK_LINK).sort((a, b) => hash(a) - hash(b));
        keys.forEach((k, tag) => {
            for (const i of [objects!.at.get(k)!, ...linked.get(k)!]) toks.dyn[i]![TOK_LINK_AT + tag] = 1;
        });
    }

    // What is happening now: the attack under way and the chain's last link, on their cards.
    const now = nowOf(log, view, team, duel);
    const mark = (uid: string | undefined, column: number, on = 1) => {
        if (!uid || !on) return;
        for (const [side, t] of [[view.me, team], [view.opp, 1 - team]] as const) {
            const at = (location: number, seq: number) => {
                const i = toks.byKey(TokenList.key(t, location, seq));
                if (i >= 0) toks.dyn[i]![TOK_NOW_AT + column] = 1;
            };
            side.monsters.forEach((c, i) => c?.uid === uid && at(L.MZONE, i));
            side.spells.forEach((c, i) => c?.uid === uid && at(L.SZONE, i));
            if (side.field?.uid === uid) at(L.SZONE, 5);
            side.pendulum.forEach((c, i) => c?.uid === uid && at(L.SZONE, 6 + i));
            side.grave.forEach((c, i) => c.uid === uid && at(L.GRAVE, i));
            side.hand.forEach((c, i) => c?.uid === uid && t === team && at(L.HAND, i));
        }
    };
    if (now.battle) {
        mark(now.battle.attacker, 0);
        mark(now.battle.target, 1);
    }
    const link = view.chain[view.chain.length - 1];
    if (link) {
        mark(link.uid, 2);
        mark(link.uid, 3, link.side === 'me' ? 1 : 0);
    }

    // Options.
    const optFeat = new Float32Array(options.length * D_OPT);
    options.forEach((o, i) => {
        const base = i * D_OPT;
        optFeat[base + OPT.indexOf(o.kind)] = 1;
        if (o.desc !== undefined) {
            const code = Number(o.desc >> 20n), index = Number(o.desc & 0xfffffn);
            if (code) optFeat[base + OPT.length + Math.min(index, 7)] = 1;
            else optFeat[base + OPT.length + 8] = 1; // a system string
            // Whose effect it is (an option of another card's effect than the card pointed at).
            const own = optPtr[i]! >= 0 && code && table.rowOf(code) === toks.rows[optPtr[i]!];
            optFeat[base + OPT.length + 9] = own ? 1 : 0;
        }
        if (o.direct) optFeat[base + OPT.length + 10] = 1;
        optFeat[base + OPT.length + 11] = options.length > 1 ? i / (options.length - 1) : 0;
        const v = base + OPT.length + 12;
        if (o.value !== undefined && o.value < VALUES) optFeat[v + o.value] = 1;
        if (o.size !== undefined) optFeat[v + VALUES] = Math.min(o.size / 12, 2);
        if (o.mine !== undefined) optFeat[v + VALUES + 1] = Math.min(o.mine / 5, 1);
        if (o.theirs !== undefined) optFeat[v + VALUES + 2] = Math.min(o.theirs / 5, 1);
    });

    // The state.
    const g = new Float32Array(D_GLOB);
    const me = view.me, opp = view.opp;
    let o = 0;
    g[o++] = Math.min(me.lp / 8000, 2);
    g[o++] = Math.min(opp.lp / 8000, 2);
    g[o++] = Math.max(-1, Math.min(1, (me.lp - opp.lp) / 8000));
    g[o++] = Math.min(view.turn / 20, 2);
    g[o++] = view.turnPlayer === 'me' ? 1 : 0;
    g[o++] = me.hand.length / 10;
    g[o++] = opp.hand.length / 10;
    g[o++] = me.deck / 40;
    g[o++] = opp.deck / 40;
    g[o++] = me.extra / 15;
    g[o++] = opp.extra / 15;
    g[o++] = me.grave.length / 20;
    g[o++] = opp.grave.length / 20;
    g[o++] = me.banished.length / 20;
    g[o++] = opp.banished.length / 20;
    g[o++] = me.monsters.filter(Boolean).length / 5;
    g[o++] = opp.monsters.filter(Boolean).length / 5;
    g[o++] = (me.spells.filter(Boolean).length + (me.field ? 1 : 0)) / 5;
    g[o++] = (opp.spells.filter(Boolean).length + (opp.field ? 1 : 0)) / 5;
    g[o++] = view.chain.length / 5;
    const sel = m.type === M.SELECT_CARD || m.type === M.SELECT_TRIBUTE || m.type === M.SELECT_UNSELECT_CARD || m.type === M.SELECT_SUM ? m : null;
    g[o++] = sel ? Math.min(sel.min / 5, 1) : 0;
    g[o++] = sel ? Math.min(sel.max / 5, 1) : 0;
    g[o++] = Math.min((pending?.picked.length ?? (m.type === M.SELECT_UNSELECT_CARD ? m.unselect_cards.length : 0)) / 5, 1);
    g[o++] = m.type === M.SELECT_CHAIN && m.forced ? 1 : 0;
    g[o++] = m.type === M.SELECT_CHAIN && duel.quietFor(m, team) ? 1 : 0;
    g[o++] = Math.min(mem.idleActions / IDLE_CAP, 1);
    // A level sum: its target and how far the cards chosen so far get; a declaration of several values: how many are left.
    const sumSoFar = m.type === M.SELECT_SUM ? [...m.selects_must, ...(pending?.picked ?? []).map((i) => m.selects[i]!)].reduce((a, c) => a + (c.amount & 0xffff), 0) : 0;
    g[o++] = m.type === M.SELECT_SUM ? Math.min(m.amount / 12, 2) : 0;
    g[o++] = m.type === M.SELECT_SUM && m.amount ? Math.min(sumSoFar / m.amount, 2) : 0;
    g[o++] = m.type === M.ANNOUNCE_RACE || m.type === M.ANNOUNCE_ATTRIB ? Math.min((m.count - (pending?.picked.length ?? 0)) / 3, 1) : 0;
    g[o + KINDS.indexOf(kindOf(m))] = 1;
    o += KINDS.length;
    g[o + PHASES.indexOf(view.phase)] = 1;
    o += PHASES.length;
    const hint = duel.selectHintOf(team);
    const hk = !sel ? -1 : hint === HINT_ATTACK_TARGET || mem.attacker ? 3 : HARM_HINTS.has(hint) ? 0 : HELP_HINTS.has(hint) ? 1 : COST_HINTS.has(hint) || m.type === M.SELECT_TRIBUTE || m.type === M.SELECT_SUM ? 2 : 4;
    if (hk >= 0) g[o + hk] = 1;
    o += HINT_KINDS.length;
    // What is happening now (GLOB_NOW).
    if (now.battle) {
        const b = now.battle, mineAttacks = b.team === team;
        g[o] = mineAttacks ? 1 : 0;
        g[o + 1] = mineAttacks ? 0 : 1;
        g[o + 2] = b.target ? 0 : 1;
        g[o + 3] = now.damageStep ? 1 : 0;
        g[o + 4] = Math.max(-1, Math.min(1, now.margin / 4000));
        g[o + 5] = Math.min(now.loseMe / 4000, 2);
        g[o + 6] = Math.min(now.loseOpp / 4000, 2);
        g[o + 7] = now.loseMe >= me.lp ? 1 : now.loseOpp >= opp.lp ? -1 : 0;
    }
    o += 8;
    const timing = m.type === M.SELECT_CHAIN ? Number(m.hint_timing) | Number(m.hint_timing_other) : 0;
    for (let k = 0; k < TIMING_BITS; k++) g[o + k] = (timing >>> k) & 1;
    o += TIMING_BITS;
    const play = (duel as unknown as { lastPlay: { team: Team; k: 'summon' | 'set'; how: 'normal' | 'special' | 'flip' } | null }).lastPlay;
    if (play) {
        g[o + (play.k === 'set' ? 3 : play.how === 'normal' ? 0 : play.how === 'special' ? 1 : 2)] = 1;
        g[o + 4] = play.team === team ? 1 : 0;
    }
    g[o + 5] = (duel as unknown as { lastActor: Team | null }).lastActor === team ? 1 : 0;
    o += 6;
    if (sel && hint >= HINT_FROM && hint < HINT_FROM + HINT_CODES) g[o + hint - HINT_FROM] = 1;
    o += HINT_CODES;
    g[o++] = sel && hint >= 1 << 20 ? 1 : 0;
    if (o !== D_GLOB) throw new Error(`Global layout is off: ${o} != ${D_GLOB}`);

    const nTok = toks.rows.length;
    const tokDynArr = new Float32Array(nTok * D_TOK);
    toks.dyn.forEach((d, i) => tokDynArr.set(d, i * D_TOK));
    return {
        obs: { nTok, tokRow: Int32Array.from(toks.rows), tokDyn: tokDynArr, glob: g, nOpt: options.length, optFeat, optPtr, ctxPtr, tokTrue, deckTop: deckTopRows },
        options,
    };
}

/**
 * Applies the pick of option `i`. Returns the full answer when the question is answered, or the
 * run's next state when more picks are to come.
 */
export function applyChoice(m: OcgMessage, built: Built, i: number, pending: Pending | null, mem: PlayerMemory): { answer: OcgResponse } | { pending: Pending } {
    const opt = built.options[i]!;
    if (m.type !== M.SELECT_CARD && m.type !== M.SELECT_BATTLECMD) mem.attacker = null;
    if (m.type === M.SELECT_IDLECMD) mem.idleActions++;
    if (m.type === M.SELECT_IDLECMD || m.type === M.SELECT_BATTLECMD) mem.loop = { ...mem.loop, last: { key: actionKey(opt), state: mem.loop.state } };
    if (opt.kind === 'chain' || opt.kind === 'battle_activate' || (opt.kind === 'yes' && m.type === M.SELECT_EFFECTYN)) {
        const code = opt.ptr?.code ?? 0;
        mem.loop = { ...mem.loop, uses: { ...mem.loop.uses, [code]: (mem.loop.uses[code] ?? 0) + 1 } };
    }
    if (m.type === M.SELECT_BATTLECMD) mem.attacker = opt.kind === 'attack' ? { ...(opt.ptr as Loc) } : null;
    if (m.type === M.SELECT_CARD && mem.attacker && (opt.kind === 'finish' || (pending?.picked.length ?? 0) + 1 >= m.max)) mem.attacker = null;
    if (opt.answer) return { answer: opt.answer };
    // A run of picks (SELECT_CARD, SELECT_TRIBUTE, SELECT_SUM, ANNOUNCE_RACE / _ATTRIB).
    const picked = [...(pending?.picked ?? [])];
    if (opt.pick! >= 0) picked.push(opt.pick!);
    const done = (() => {
        if (opt.pick === -1) return true;
        // A sum ends with its finish option (the only one left once the sum is made, so taken without asking).
        if (m.type === M.SELECT_SUM) return false;
        if (m.type === M.ANNOUNCE_RACE || m.type === M.ANNOUNCE_ATTRIB) return picked.length >= m.count || built.options.length <= 1;
        if (m.type === M.SELECT_CARD) return picked.length >= m.max || picked.length >= m.selects.length;
        if (m.type === M.SELECT_TRIBUTE) {
            const sum = picked.reduce((s, j) => s + tributes(m.selects[j]!.release_param), 0);
            return sum >= m.min || picked.length >= m.max || picked.length >= m.selects.length;
        }
        return true;
    })();
    if (!done) return { pending: { m, picked } };
    if (m.type === M.SELECT_TRIBUTE) return { answer: { type: R.SELECT_TRIBUTE, indicies: picked } };
    if (m.type === M.SELECT_SUM) return { answer: { type: R.SELECT_SUM, indicies: [...m.selects_must.map((_, j) => j), ...picked.map((j) => m.selects_must.length + j)] } };
    if (m.type === M.ANNOUNCE_RACE) return { answer: { type: R.ANNOUNCE_RACE, races: picked.map((j) => 1n << BigInt(j)) as never } };
    if (m.type === M.ANNOUNCE_ATTRIB) return { answer: { type: R.ANNOUNCE_ATTRIB, attributes: picked.map((j) => 1 << j) as never } };
    return { answer: { type: R.SELECT_CARD, indicies: picked } };
}
