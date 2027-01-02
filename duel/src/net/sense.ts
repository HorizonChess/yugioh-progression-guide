import { OcgMessageType as M, type OcgMessage } from 'ocgcore-wasm';
import type { DuelCardView } from '@ygo/shared';
import type { DuelSession, Team } from '../session';
import { cardRows } from './data';
import { EventLog } from './events';
import type { PlayerMemory } from './obs';

/*
 * Moves that look pointless from what their player can see: they have to prove themselves. The net was taught by duels full
 * of effects, where an attack is nearly always right: against a plain wall it ran the same monster into the same 1800 DEF turn
 * after turn, and, as it isn't told which monster an Equip Spell is on, it Tributed the one carrying a sword rather than the
 * weaker one beside it. Such a move is rated just under the best of the others, so it's never played by habit. But it isn't
 * forbidden: the look-ahead still tries it, and plays it where it leads somewhere better (a monster wanted in the Graveyard).
 * A monster whose own text says something about battle, being destroyed or leaving the field is the net's to judge.
 */
const EFFECT = 0x20, SPELL = 0x2, TRAP = 0x4, QUICK = 0x10000;
/** What changes a battle: a card like this at hand, and an attack that looks lost may not be. */
const BATTLE = /EFFECT_(?:UPDATE|SET|SWAP)_(?:BASE_)?(?:ATTACK|DEFENSE)|EFFECT_SWAP_AD|EFFECT_INDESTRUCTABLE_BATTLE|ChangePosition|EVENT_(?:PRE_DAMAGE|BATTLE|DAMAGE_STEP)|EFFECT_(?:AVOID|REFLECT)_BATTLE_DAMAGE/;

/** What a monster may gain by losing a battle, or do in one. */
const OWN = /EVENT_(?:BATTLE|BE_BATTLE|DESTROY|TO_GRAVE|LEAVE_FIELD|REMOVE|DAMAGE|ATTACK|PRE_DAMAGE|PHASE)|EFFECT_(?:MUST_ATTACK|DESTROY_REPLACE|SELF_DESTROY)|FLAG_BATTLE/;
/** How much less likely than the best other move such a move counts as: near enough for the look-ahead to try it. */
const UNDER = 0.7;

/** For the lab: who plays without it. */
export const senseTuning: { without: ((duel: DuelSession, team: Team) => boolean) | null } = { without: null };

interface Move { kind: string; ptr: { code?: number; controller?: number; location?: number; sequence?: number } | null }

const typeOf = (code: number) => cardRows()[String(code)]?.type ?? EFFECT;
const plain = (c: DuelCardView | null | undefined) => !!c?.code && !(typeOf(c.code) & EFFECT);

/** What `attacker` would meet in `target`: its ATK or DEF, and whether it lies in Defense Position; null when that can't be known. */
function wall(target: DuelCardView, known: number): { value: number; defense: boolean } | null {
    if (target.faceUp) {
        const value = target.defense ? target.def : target.atk;
        return value === undefined || value < 0 ? null : { value, defense: !!target.defense };
    }
    const def = known ? cardRows()[String(known)]?.def : undefined;
    return def === undefined || def < 0 ? null : { value: def, defense: true };
}

/** Nothing to gain from the attack, as far as its player can see: the target isn't destroyed, and the attacker is, or its player takes the difference. */
export function fruitless(duel: DuelSession, team: Team, a: DuelCardView, t: DuelCardView): boolean {
    const w = wall(t, EventLog.of(duel)?.shownAs(team, t.uid) ?? 0);
    return !!w && a.atk !== undefined && (w.defense ? a.atk <= w.value : a.atk < w.value);
}

const EARTHSHAKER = 60866277;
/**
 * Earthshaker: its player names two Attributes, the rival picks one of them, and every face-up monster of it is destroyed. So a
 * pair is worth what the rival's better pick leaves. The best pair (as bits) of those `available`, and what it's worth, in ATK.
 */
export function shakerPair(duel: DuelSession, team: Team, available = 0xff): { pair: number[]; worth: number } | null {
    const view = duel.view(team), gain = new Map<number, number>();
    for (const [side, sign] of [[view.me, -1], [view.opp, 1]] as const) for (const c of side.monsters) {
        const bit = c?.faceUp && c.code ? (cardRows()[String(c.code)]?.attribute ?? 0) & available : 0;
        if (bit) gain.set(bit, (gain.get(bit) ?? 0) + sign * (400 + Math.max(c!.atk ?? 0, c!.def ?? 0)));
    }
    const all = [...gain].sort((a, b) => b[1] - a[1]);
    return all.length < 2 ? null : { pair: [all[0]![0], all[1]![0]], worth: all[1]![1] };
}

/** The options' ratings, with the pointless ones under the best of the others (when there are others). */
export function commonSense(logits: Float32Array, options: readonly Move[], m: OcgMessage, duel: DuelSession, team: Team, mem: Pick<PlayerMemory, 'attacker'>): Float32Array {
    const shakes = (m.type === M.SELECT_CHAIN || m.type === M.SELECT_IDLECMD) && options.some((o) => o.ptr?.code === EARTHSHAKER);
    if (!shakes && m.type !== M.SELECT_BATTLECMD && m.type !== M.SELECT_TRIBUTE && !(m.type === M.SELECT_CARD && mem.attacker)) return logits;
    if (senseTuning.without?.(duel, team)) return logits;
    const view = duel.view(team), script = (code: number) => duel.engine.readScript(`c${code}.lua`) ?? '';
    const cardAt = (p: Move['ptr']) => (p && p.location === 4 ? (p.controller === team ? view.me : view.opp).monsters[p.sequence ?? -1] ?? null : null);
    const lost = (a: DuelCardView, t: DuelCardView) => fruitless(duel, team, a, t);
    /** Nothing in its text that could make losing worth it. */
    const simple = (c: DuelCardView) => plain(c) || (!!c.code && !OWN.test(script(c.code)) && !BATTLE.test(script(c.code)));
    let bad: boolean[];
    if (shakes) bad = options.map((o) => (o.kind === 'chain' || o.kind === 'activate') && o.ptr?.code === EARTHSHAKER && (shakerPair(duel, team)?.worth ?? 0) <= 0);
    else if (m.type === M.SELECT_TRIBUTE) {
        const offered = options.map((o) => (o.kind === 'pick' ? cardAt(o.ptr) : null));
        /** As good in both, and better in one. */
        const over = (a: DuelCardView, b: DuelCardView) => a.atk! >= b.atk! && a.def! >= b.def! && (a.atk! > b.atk! || a.def! > b.def!);
        const sure = (c: DuelCardView | null): c is DuelCardView => plain(c) && c!.faceUp && c!.atk !== undefined && c!.def !== undefined;
        bad = offered.map((c, i) => sure(c) && options[i]!.ptr!.controller === team && offered.some((d, j) => sure(d) && options[j]!.ptr!.controller === team && over(c, d)));
    } else {
        // A card of its own that could turn the battle, and that it could still use (not one already lying face-up: what that does is in the ATK).
        const quick = (c: DuelCardView) => (typeOf(c.code) & (SPELL | QUICK)) === (SPELL | QUICK);
        const trick = [...view.me.spells.filter((c) => c && !c.faceUp && (quick(c) || (typeOf(c.code) & TRAP) !== 0)), ...view.me.hand.filter(quick)].some((c) => !!c?.code && BATTLE.test(script(c.code)));
        if (trick) return logits;
        const targets = view.opp.monsters.filter((c): c is DuelCardView => !!c);
        if (m.type === M.SELECT_BATTLECMD) bad = options.map((o) => {
            const a = o.kind === 'attack' && !(o as { direct?: boolean }).direct ? cardAt(o.ptr) : null;
            return !!a && simple(a) && targets.length > 0 && targets.every((t) => lost(a, t));
        });
        else {
            const a = cardAt(mem.attacker as Move['ptr']);
            bad = options.map((o) => { const t = o.kind === 'pick' && o.ptr?.controller !== team ? cardAt(o.ptr) : null; return !!a && simple(a) && !!t && lost(a, t); });
        }
    }
    if (!bad.includes(true) || !bad.includes(false)) return logits;
    const under = Math.max(...logits.filter((_, i) => !bad[i])) - UNDER;
    return Number.isFinite(under) ? logits.map((l, i) => (bad[i] ? Math.min(l, under) : l)) : logits;
}
