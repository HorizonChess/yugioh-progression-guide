import { OcgMessageType as M, OcgResponseType as R, type OcgMessage, type OcgResponse } from 'ocgcore-wasm';
import { heuristicAnswer } from '../bot';
import { beliefOf, guessScript, rng } from '../bot-belief';
import type { DuelSession, Team } from '../session';
import { cardRows } from './data';
import { Forks } from './forks';
import { applyChoice, netAnswers, newMemory, optionsOf, type Built, type Option, type Pending, type PlayerMemory } from './obs';

/*
 * "Can I win this turn?" At its decisions in its own turn the bot tries sequences of its own moves in copies of the duel,
 * the most promising first, until one brings the rival to 0 or the moves or the time run out. The net knows what usually
 * works; a win three cards deep (Premature Burial on Kaibaman, his effect, Blue-Eyes, attack) is exactly what it misses.
 * Only the rules engine is needed, so it runs on any device.
 *
 * It never peeks: a line is found in a copy where the rival's hidden cards and both decks are guessed, with the rival
 * letting everything through; then it's played in other guesses, with the rival answering. Its win rate there is the
 * line's worth (`WinLine.odds`), for the caller to hold against what it would do otherwise.
 */
export interface WinOptions {
    /** Moves tried at most (each about 2-4 ms), the deepest line, and milliseconds in all. */
    nodes: number;
    depth: number;
    budget: number;
    /** Other guesses a line is played in. */
    checks: number;
}
export const WIN_SEARCH: WinOptions = { nodes: 400, depth: 24, budget: 1500, checks: 12 };
export interface WinLine { answer: OcgResponse; odds: number; steps: string[][]; nodes: number }

interface Copy { duel: DuelSession; answer: OcgResponse | null; mem: PlayerMemory }
interface Node { steps: string[][]; score: number }
/** What can't win this turn. */
const IDLE = new Set(['mset', 'sset', 'to_ep', 'to_m2', 'pos_fd_atk', 'pos_fd_def']);
const turnOf = (d: DuelSession) => (d as unknown as { turn: number }).turn;
const atk = (code?: number) => Math.max(0, cardRows()[String(code ?? 0)]?.atk ?? 0);

export class WinSearch {
    /** Whether to look at all now (a browser first fetches the scripts of the cards it may guess). */
    ready = true;
    private readonly forks = new Forks();
    private readonly rand: () => number;
    /** The turn (of which duel) in which nothing was found, and how many cards it had seen then. */
    private none = new WeakMap<DuelSession, string>();
    private taken = new WeakMap<DuelSession, { turn: number; moves: number }>();
    readonly stats = { asked: 0, searched: 0, found: 0, nodes: 0, ms: 0, late: 0 };

    /** `leave`: asked now and then while it looks; true makes it give up at once (the player left the game). */
    constructor(readonly opts: WinOptions = WIN_SEARCH, private readonly leave: () => boolean = () => false, seed = Math.floor(Math.random() * 2 ** 31)) {
        this.rand = rng(seed);
    }

    /** A line that wins this turn, or null. `mem`: the player's memory of its turn (copied, not changed). */
    async find(duel: DuelSession, team: Team, m: OcgMessage, mem: PlayerMemory): Promise<WinLine | null> {
        if (!this.ready) return null;
        const view = duel.view(team);
        if (view.turnPlayer !== 'me' || view.turn < 2 || !netAnswers(m)) return null;
        // (A line that never gets anywhere is dropped: no turn has this many moves.)
        const t = this.taken.get(duel);
        if (t?.turn === view.turn && t.moves > 60) return null;
        this.stats.asked++;
        // Out of reach: more than the monsters it has or could bring back could do.
        const reach = [...view.me.monsters, ...view.me.hand, ...view.me.grave, ...view.opp.grave, ...view.opp.monsters].map((c) => (c && 'atk' in c && c.atk != null ? c.atk : atk(c?.code))).sort((a, b) => b - a).slice(0, 4).reduce((a, b) => a + b, 0);
        if (view.opp.lp > reach) return null;
        const state = `${view.turn}:${view.me.hand.length}:${view.me.monsters.filter(Boolean).length}:${view.opp.lp}`;
        if (this.none.get(duel) === state) return null;
        const t0 = performance.now(), end = t0 + this.opts.budget;
        this.stats.searched++;
        await this.forks.ready(3); // (The guess, the line being tried, and its check in another guess.)
        const belief = beliefOf(duel, team), guess = () => guessScript(duel, team, belief, rng(Math.floor(this.rand() * 2 ** 31)));
        const base = this.copy(duel, team, m, mem, guess());
        if (!base) return null;
        let line: WinLine | null = null, nodes = 0;
        try {
            const open: Node[] = [{ steps: [], score: 0 }], seen = new Set<string>();
            while (open.length && nodes < this.opts.nodes && performance.now() < end) {
                let at = 0;
                for (let i = 1; i < open.length; i++) if (open[i]!.score > open[at]!.score) at = i;
                const node = open.splice(at, 1)[0]!;
                nodes++;
                const c = this.copy(base.duel, team, m, mem, null);
                if (!c) break;
                try {
                    const w = this.replay(c, team, node.steps, false);
                    if (w === 'won') {
                        const odds = this.check(duel, team, m, mem, node.steps, guess, end);
                        if (odds > (line?.odds ?? 0)) line = { answer: this.first(duel, team, m, { ...mem }, node.steps)!, odds, steps: node.steps, nodes };
                        if (odds > 0.6) break;
                        continue;
                    }
                    if (w === 'lost' || node.steps.length >= this.opts.depth) continue;
                    const key = this.key(c.duel, team, w);
                    if (seen.has(key)) continue;
                    seen.add(key);
                    const worth = this.worth(c.duel, team);
                    for (const run of this.runs(c.duel, team, w, c.mem)) open.push({ steps: [...node.steps, run.keys], score: worth + run.bonus - node.steps.length * 3 });
                } finally {
                    this.forks.release(c.duel);
                }
                if (nodes % 24 === 0) {
                    await new Promise((r) => setTimeout(r, 0));
                    if (this.leave()) return null;
                }
            }
            if (!line) this.none.set(duel, state);
            else this.taken.set(duel, { turn: view.turn, moves: t?.turn === view.turn ? t.moves + 1 : 1 });
        } finally {
            this.forks.release(base.duel);
        }
        this.stats.nodes += nodes;
        this.stats.ms += performance.now() - t0;
        if (performance.now() > end) this.stats.late++;
        if (line) this.stats.found++;
        return line;
    }

    /** How near the position is to a win, 0-100 and more: the damage its monsters could do now against the rival's life points. */
    private worth(duel: DuelSession, team: Team): number {
        const v = duel.view(team), mine = v.me.monsters.flatMap((c) => (c && !(c.defense && v.phase === 'BP') ? [c.atk ?? 0] : [])).sort((a, b) => b - a);
        let damage = 0;
        const theirs = v.opp.monsters.flatMap((c) => (c ? [{ power: c.faceUp ? (c.defense ? c.def ?? 0 : c.atk ?? 0) : 1500, open: c.faceUp && !c.defense }] : [])).sort((a, b) => b.power - a.power);
        for (const t of theirs) {
            const i = mine.filter((a) => a >= t.power).length - 1; // (Strongest first: the weakest that beats it.)
            if (i < 0) {
                // (One it can't beat stands in the way: only damage over weaker ones counts.)
                mine.length = 0;
                break;
            }
            if (t.open) damage += mine[i]! - t.power;
            mine.splice(i, 1);
        }
        damage += mine.reduce((a, b) => a + b, 0);
        return 100 * Math.min(1.2, damage / Math.max(1, v.opp.lp)) + Math.min(30, mine.reduce((a, b) => a + b, 0) / 200);
    }

    /** The question as it stands, whatever order of moves led there. */
    private key(duel: DuelSession, team: Team, w: { m: OcgMessage }): string {
        const v = duel.view(team), side = (s: typeof v.me) => [s.lp, s.hand.map((c) => c.code).sort(), s.monsters.map((c) => c && [c.code, c.atk, c.defense, c.faceUp]), s.spells.map((c) => c && [c.code, c.faceUp]), s.grave.length];
        return JSON.stringify([w.m, side(v.me), side(v.opp)], (_k, x: unknown) => (typeof x === 'bigint' ? `${x}` : x));
    }

    /** What the player can answer here (a pick of several cards as one), each with how promising it looks. */
    private runs(duel: DuelSession, team: Team, m: { m: OcgMessage }, mem: PlayerMemory): { keys: string[]; bonus: number }[] {
        const out: { keys: string[]; bonus: number }[] = [], view = duel.view(team);
        const go = (pending: Pending | null, keys: string[], bonus: number) => {
            if (out.length >= 40) return;
            const own = { ...mem }, options = optionsOf(m.m, pending, own, view, duel, team), had = new Set<string>();
            options.forEach((o, i) => {
                const k = keyOf(o, team);
                if (IDLE.has(o.kind) || had.has(k)) return;
                had.add(k);
                const r = applyChoice(m.m, { options } as unknown as Built, i, pending, { ...own });
                const b = bonus + bonusOf(o);
                if ('answer' in r) out.push({ keys: [...keys, k], bonus: b });
                else if (keys.length < 4) go(r.pending, [...keys, k], b);
            });
        };
        go(null, [], 0);
        return out;
    }

    /** The answer a run of picks makes here, or null where it can't be made. */
    private answerOf(duel: DuelSession, team: Team, m: OcgMessage, mem: PlayerMemory, keys: string[]): OcgResponse | null {
        let pending: Pending | null = null;
        const view = duel.view(team);
        for (const k of keys) {
            const options = optionsOf(m, pending, mem, view, duel, team), i = options.findIndex((o) => keyOf(o, team) === k);
            if (i < 0) return null;
            const r = applyChoice(m, { options } as unknown as Built, i, pending, mem);
            if ('answer' in r) return r.answer;
            pending = r.pending;
        }
        return null;
    }

    /** Notes the line's first move in the player's own memory of the turn, as it's played for real. */
    take(duel: DuelSession, team: Team, m: OcgMessage, mem: PlayerMemory, line: WinLine): OcgResponse {
        return this.first(duel, team, m, mem, line.steps) ?? line.answer;
    }

    /** The line's first answer: where only one thing could help, that (replay doesn't count it as a step). */
    private first(duel: DuelSession, team: Team, m: OcgMessage, mem: PlayerMemory, steps: string[][]): OcgResponse | null {
        const only = this.runs(duel, team, { m }, mem), keys = only.length === 1 ? only[0]!.keys : steps[0];
        return keys ? this.answerOf(duel, team, m, mem, keys) : null;
    }

    /** Plays the steps on in a copy, to the player's next question. `answered`: the rival answers (else it lets everything through). */
    private replay(c: Copy, team: Team, steps: string[][], answered: boolean): { m: OcgMessage; team: Team } | 'won' | 'lost' {
        const turn = turnOf(c.duel);
        let i = 0;
        for (let guard = 0; guard < 400; guard++) {
            if (c.duel.result) return c.duel.result.winner === team ? 'won' : 'lost';
            const w = c.duel.botQuestion;
            if (!w || turnOf(c.duel) !== turn) return 'lost';
            let a: OcgResponse | null;
            if (w.team !== team) a = !answered && w.m.type === M.SELECT_CHAIN && !w.m.forced ? { type: R.SELECT_CHAIN, index: null } : heuristicAnswer(w.m, c.duel, w.team);
            else if (!netAnswers(w.m)) a = heuristicAnswer(w.m, c.duel, w.team);
            else {
                const only = this.runs(c.duel, team, w, c.mem);
                // (Nothing to decide: a chain window with nothing worth chaining, the one target there is.)
                if (only.length === 1) a = this.answerOf(c.duel, team, w.m, c.mem, only[0]!.keys);
                else if (i < steps.length) a = this.answerOf(c.duel, team, w.m, c.mem, steps[i++]!);
                else return only.length ? w : 'lost';
            }
            if (!a) return 'lost';
            c.answer = a;
            try {
                c.duel.botThink();
            } catch {
                return 'lost';
            }
        }
        return 'lost';
    }

    /** How often the line wins in other guesses at what's hidden, with the rival answering. */
    private check(duel: DuelSession, team: Team, m: OcgMessage, mem: PlayerMemory, steps: string[][], guess: () => string, end: number): number {
        let won = 0, tried = 0;
        for (let i = 0; i < this.opts.checks; i++) {
            // (Out of time: what a few guesses say.)
            if (tried >= 4 && performance.now() > end) break;
            const c = this.copy(duel, team, m, mem, guess());
            if (!c) continue;
            tried++;
            try {
                if (this.replay(c, team, steps, true) === 'won') won++;
            } finally {
                this.forks.release(c.duel);
            }
        }
        return tried ? won / tried : 0;
    }

    private copy(from: DuelSession, team: Team, m: OcgMessage, mem: PlayerMemory, script: string | null): Copy | null {
        const c: Copy = { duel: null as unknown as DuelSession, answer: null, mem: { ...newMemory(), ...mem } };
        const answerer = () => {
            const a = c.answer;
            c.answer = null;
            if (!a) throw new Error('No answer ready');
            return a;
        };
        const copy = this.forks.copy(from, { answerer, pauseForBot: true, unwatched: true }, script !== null);
        if (!copy) return null;
        c.duel = copy;
        const w = copy.botQuestion;
        if (w && w.team === team && w.m.type === m.type && (script === null || copy.runScript(script))) return c;
        this.forks.release(copy);
        return null;
    }
}

/** An option by what it does (the same in every guess): copies of one card count as one, the rival's cards by their place. */
function keyOf(o: Option, team: Team): string {
    const p = o.ptr, place = p ? (p.controller === team ? `${p.location}` : `r${p.location}.${p.sequence}`) : '';
    return `${o.kind}:${p?.code ?? o.code ?? 0}:${place}:${o.desc ?? ''}:${o.value ?? ''}`;
}

function bonusOf(o: Option): number {
    switch (o.kind) {
        case 'attack': return 20 + atk(o.ptr?.code) / 200;
        case 'to_bp': return 12;
        case 'activate': case 'spsummon': case 'battle_activate': return 10;
        case 'summon': return 6 + atk(o.ptr?.code) / 400;
        case 'pick': return atk(o.ptr?.code) / 400;
        case 'pass': case 'yes': case 'pos_fu_atk': return 4;
        case 'chain': return 2;
        default: return 0;
    }
}
