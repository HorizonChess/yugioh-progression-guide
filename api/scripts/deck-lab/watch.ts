// What the bot does that looks silly, seen as a duel goes by (stored ones: ../scan-duels.ts; the bot against itself: silly.ts).
import { OcgMessageType as M, type OcgMessage, type OcgResponse } from 'ocgcore-wasm';
import type { DuelCardView } from '@ygo/shared';
import { cardRows } from '@ygo/duel/net/data';
import { commonSense, fruitless } from '@ygo/duel/net/sense';
import type { DuelSession, Team } from '@ygo/duel/session';

type Inner = { autoAnswer(m: OcgMessage): OcgResponse | null; feed(r: OcgResponse): void; lastAsked: OcgMessage; selectHintCode: [number, number]; apply(m: unknown): { k: string; fated?: boolean }[] };
type Place = { code: number; controller: number; location: number; sequence: number; can_direct?: boolean };
type Cmd = { attacks: Place[] };
type Given = { action: number; index: number | null; indicies?: number[] };
export const EARTHSHAKER = 60866277;
export const tally = () => ({ attacks: 0, lost: 0, stopped: 0, shakers: 0, shakersStopped: 0, fated: 0 });
/** What a side has on the table and in hand, roughly, in ATK. */
const worth = (v: { monsters: (DuelCardView | null)[]; spells: unknown[]; hand: unknown[] }) => v.monsters.reduce((n, c) => n + (c ? 400 + Math.max(c.atk ?? 1000, c.def ?? 0) : 0), 0) + 500 * (v.spells.filter(Boolean).length + v.hand.length);

/** Watches the seats of `bots` in `duel` (before it starts). `play`: what each Spell, Trap or effect it used alone brought it, when the chain was over. */
export function watch(duel: DuelSession, bots: readonly boolean[], sum: ReturnType<typeof tally>, line: (s: string) => void, play: (code: number, gain: number, before: string) => void = () => undefined) {
    const s = duel as unknown as Inner, name = (c: number) => (c ? duel.engine.name(c) : '?');
    const show = (c: DuelCardView | null) => c && `${name(c.code)} ${c.defense ? `DEF ${c.def ?? '?'}` : `ATK ${c.atk}`}${c.faceUp ? '' : ' face-down'}`;
    let used: { code: number; team: Team; at: number; before: string } | null = null;
    const balance = (team: Team) => { const v = duel.view(team); return worth(v.me) - worth(v.opp); };
    let auto = false, attacker: Place | null = null;
    const autoAnswer = s.autoAnswer.bind(duel), feed = s.feed.bind(duel), apply = s.apply.bind(duel);
    s.apply = (m) => { const ev = apply(m); sum.fated += ev.filter((e) => e.fated).length; return ev; };
    s.autoAnswer = (m) => { const a = autoAnswer(m); auto = !!a; return a; };
    s.feed = (r) => {
        const m = s.lastAsked as OcgMessage & { player: Team }, team = m?.player, a = r as unknown as Given;
        if (used && !duel.chain.length && !auto) { play(used.code, balance(used.team) - used.at, used.before); used = null; }
        if (!auto && m && bots[team]) look(m, team, a);
        auto = false;
        feed(r);
    };
    const look = (m: OcgMessage & { player: Team }, team: Team, a: Given) => {
        const view = duel.view(team), at = (p: { controller: number; location: number; sequence: number }) => (p.location === 4 ? (p.controller === team ? view.me : view.opp).monsters[p.sequence] ?? null : null);
        const no = (options: object[], i: number) => commonSense(new Float32Array(options.length), options as never, m, duel, team, { attacker: attacker as never })[i]! < 0;
        const bad = (mine: DuelCardView | null, t: DuelCardView | null, stopped: boolean) => { sum.lost++; if (stopped) sum.stopped++; line(`  turn ${view.turn} ${stopped ? 'STOPPED' : 'plays on'}: ${show(mine)} -> ${show(t)}  [spells ${view.me.spells.filter(Boolean).map((c) => name(c!.code) + (c!.faceUp ? '' : ' (set)')).join(', ') || '-'} | hand ${view.me.hand.map((c) => name(c.code)).join(', ') || '-'}]`); };
        if (m.type === M.SELECT_BATTLECMD) {
            attacker = null;
            const cmd = m as unknown as Cmd;
            if (a.action !== 1 || a.index === null) return;
            attacker = cmd.attacks[a.index]!;
            sum.attacks++;
            const mine = at(attacker), theirs = view.opp.monsters.filter((c): c is DuelCardView => !!c);
            if (attacker.can_direct || !theirs.length || !mine || !theirs.every((t) => fruitless(duel, team, mine, t))) return;
            const i = a.index;
            bad(mine, theirs[0]!, no([...cmd.attacks.map((ptr) => ({ kind: 'attack', ptr, direct: ptr.can_direct })), { kind: 'to_ep', ptr: null }], i));
            attacker = null;
        } else if (m.type === M.SELECT_CARD && attacker && s.selectHintCode[team] === 549 && a.indicies) {
            const picks = (m as unknown as { selects: Place[] }).selects, mine = at(attacker), t = at(picks[a.indicies[0]!]!);
            if (mine && t && fruitless(duel, team, mine, t)) bad(mine, t, no(picks.map((ptr) => ({ kind: 'pick', ptr })), a.indicies[0]!));
        } else if (m.type === M.SELECT_CHAIN || m.type === M.SELECT_IDLECMD) {
            const list = (m.type === M.SELECT_CHAIN ? (m as unknown as { selects: { code: number }[] }).selects : a.action === 5 ? (m as unknown as { activates: { code: number }[] }).activates : []) as { code: number; controller: number; location: number; sequence: number }[];
            if (a.index === null || a.index < 0 || !list[a.index]) return;
            if (!duel.chain.length) used = { code: list[a.index]!.code, team, at: balance(team), before: `${view.me.monsters.map(show).filter(Boolean).join(', ') || '-'} | ${view.opp.monsters.map(show).filter(Boolean).join(', ') || '-'}` };
            if (list[a.index]!.code !== EARTHSHAKER) return;
            sum.shakers++;
            const options = [...list.map((ptr) => ({ kind: m.type === M.SELECT_CHAIN ? 'chain' : 'activate', ptr })), { kind: 'pass', ptr: null }], stopped = no(options, a.index);
            if (stopped) sum.shakersStopped++;
            const attr = (c: DuelCardView | null) => c?.faceUp && `${show(c)} (attribute ${cardRows()[String(c.code)]?.attribute})`;
            line(`  turn ${view.turn} EARTHSHAKER ${stopped ? 'STOPPED' : 'played'}: bot ${view.me.monsters.map(attr).filter(Boolean).join(', ') || '-'} | player ${view.opp.monsters.map(attr).filter(Boolean).join(', ') || '-'}`);
        } else if (m.type === M.ANNOUNCE_ATTRIB) line(`  turn ${view.turn} names attributes ${JSON.stringify(a)}`);
    };
}
