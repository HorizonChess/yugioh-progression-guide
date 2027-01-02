import { OcgMessageType as M, type OcgMessage } from 'ocgcore-wasm';
import type { DuelCardView } from '@ygo/shared';
import type { DuelSession, Team } from '../session';
import { cardRows } from './data';
import { EventLog } from './events';
import type { PlayerMemory } from './obs';

/*
 * Moves that are never better than another one on offer, taken out before the net's favourite is played. The net was taught by
 * duels full of effects, where an attack is nearly always right: against a plain wall it ran the same monster into the same
 * 1800 DEF turn after turn, and, as it isn't told which monster an Equip Spell is on, it Tributed the one carrying a sword
 * rather than the weaker one beside it. Only what is certain from what its player can see, and only between monsters without
 * effects (one with an effect may want to be Tributed, or to lose).
 */
const EFFECT = 0x20, SPELL = 0x2, TRAP = 0x4, QUICK = 0x10000;
/** What changes a battle: a card like this at hand, and an attack that looks lost may not be. */
const BATTLE = /EFFECT_(?:UPDATE|SET|SWAP)_(?:BASE_)?(?:ATTACK|DEFENSE)|EFFECT_SWAP_AD|EFFECT_INDESTRUCTABLE_BATTLE|ChangePosition|EVENT_(?:PRE_DAMAGE|BATTLE|DAMAGE_STEP)|EFFECT_(?:AVOID|REFLECT)_BATTLE_DAMAGE/;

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

/** The options' ratings, with the senseless ones at -Infinity (never all of them). */
export function commonSense(logits: Float32Array, options: readonly Move[], m: OcgMessage, duel: DuelSession, team: Team, mem: Pick<PlayerMemory, 'attacker'>): Float32Array {
    if (m.type !== M.SELECT_BATTLECMD && m.type !== M.SELECT_TRIBUTE && !(m.type === M.SELECT_CARD && mem.attacker)) return logits;
    if (senseTuning.without?.(duel, team)) return logits;
    const view = duel.view(team), log = EventLog.of(duel);
    const cardAt = (p: Move['ptr']) => (p && p.location === 4 ? (p.controller === team ? view.me : view.opp).monsters[p.sequence ?? -1] ?? null : null);
    /** Nothing to gain: it isn't destroyed, and the attacker is, or its player takes the difference. */
    const lost = (a: DuelCardView, t: DuelCardView) => {
        const w = wall(t, log?.shownAs(team, t.uid) ?? 0);
        return !!w && a.atk !== undefined && (w.defense ? a.atk <= w.value : a.atk < w.value);
    };
    let bad: boolean[];
    if (m.type === M.SELECT_TRIBUTE) {
        const offered = options.map((o) => (o.kind === 'pick' ? cardAt(o.ptr) : null));
        /** As good in both, and better in one. */
        const over = (a: DuelCardView, b: DuelCardView) => a.atk! >= b.atk! && a.def! >= b.def! && (a.atk! > b.atk! || a.def! > b.def!);
        const sure = (c: DuelCardView | null): c is DuelCardView => plain(c) && c!.faceUp && c!.atk !== undefined && c!.def !== undefined;
        bad = offered.map((c, i) => sure(c) && options[i]!.ptr!.controller === team && offered.some((d, j) => sure(d) && options[j]!.ptr!.controller === team && over(c, d)));
    } else {
        // A card of its own that could turn the battle: then the net may know what it's doing.
        const trick = [...view.me.spells, ...view.me.hand].some((c) => c?.code && ((typeOf(c.code) & TRAP) !== 0 || (typeOf(c.code) & (SPELL | QUICK)) === (SPELL | QUICK)) && BATTLE.test(duel.engine.readScript(`c${c.code}.lua`) ?? ''));
        if (trick) return logits;
        const targets = view.opp.monsters.filter((c): c is DuelCardView => !!c);
        if (m.type === M.SELECT_BATTLECMD) bad = options.map((o) => {
            const a = o.kind === 'attack' && !(o as { direct?: boolean }).direct ? cardAt(o.ptr) : null;
            return !!a && plain(a) && targets.length > 0 && targets.every((t) => lost(a, t));
        });
        else {
            const a = cardAt(mem.attacker as Move['ptr']);
            bad = options.map((o) => { const t = o.kind === 'pick' && o.ptr?.controller !== team ? cardAt(o.ptr) : null; return !!a && plain(a) && !!t && lost(a, t); });
        }
    }
    if (!bad.includes(true) || !bad.includes(false)) return logits;
    return logits.map((l, i) => (bad[i] ? -Infinity : l));
}
