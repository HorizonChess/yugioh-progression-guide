import { OcgMessageType as M, type OcgMessage, type OcgResponse } from 'ocgcore-wasm';
import { heuristicAnswer } from '../bot';
import { beliefOf, guessScript, rng } from '../bot-belief';
import type { DuelSession, Team } from '../session';
import { skipCancelled } from './cancelled';
import { commonSense } from './sense';
import { cardRows, type FeatureTable } from './data';
import { EventLog } from './events';
import { Forks } from './forks';
import type { NetBot } from './netbot';
import { applyChoice, netAnswers, newMemory, observe, type Obs, type Pending, type PlayerMemory } from './obs';
import type { Evaluated, Policy } from './policy';

/*
 * The trained bot's look-ahead, on the player's device. At its main-phase, battle and chain decisions, its few likeliest
 * moves are each played on in copies of the duel, the net playing both sides, to the start of its next turn, and scored
 * by the net's value there. What it can't see is guessed anew for each round of copies, the same guess for every move, so
 * most of the luck cancels. The net's own move stands unless another beats it by more than the noise. It thinks for
 * `budget` milliseconds at most: a slow phone looks at fewer guesses, not longer.
 *
 * Measured in the self-play repo (ygo-selfplay src/careful-search.ts), without a time limit: 63.7% ± 2.0 against the
 * hand-made hard bot, where the net alone has 57.9% on the same deals.
 */
export interface LookAheadOptions {
    /** Moves tried beside each other at most, and the least odds (of the likeliest one's) a move needs to be tried. */
    k: number;
    minOdds: number;
    /** Guesses a round (each needs a copy per move, 16 MB each), and at most. */
    round: number;
    guesses: number;
    /** Standard errors a move must be ahead by: at the end, and to stop early. */
    z: number;
    zStop: number;
    /** Milliseconds a decision may take. */
    budget: number;
    /** Who plays the copies on: the nets (about 25 answers a copy), or the hand-made bot's plain play (measured: worse against the hand-made bot). */
    by: 'net' | 'plain';
    /** Whole turns played on after this one before a copy is scored: 1, to the start of its own next turn; 0, to the start of the rival's. */
    turns: number;
    /** Looks ahead at the questions within an effect or a summon too: which card, attack or defence position, yes or no, which option. */
    more: boolean;
}
export const LOOK_AHEAD: LookAheadOptions = { k: 4, minOdds: 0.03, round: 4, guesses: 8, z: 1, zStop: 2.5, budget: 2500, by: 'net', turns: 1, more: false };
/**
 * For a quick graphics chip and plenty of memory (48 copies at once, 770 MB): more moves tried, at more guesses, asked about together,
 * which such a chip answers about as fast as a few (ygo-selfplay scripts/how-strong.ts, 1,205 decisions: +1.06 points of win rate against +0.72).
 */
export const STRONG: LookAheadOptions = { ...LOOK_AHEAD, k: 6, minOdds: 0.005, round: 8, guesses: 16 };
/**
 * For a device without a fast graphics chip: only to the start of the rival's turn, two guesses a round and four at most. A fifth of the net's work
 * (about 90 positions a decision, not 490) for two thirds of what looking ahead gains (ygo-selfplay scripts/how-far.ts, 1,022 decisions: +0.56 against +0.87 points of win rate).
 */
export const LIGHT: LookAheadOptions = { ...LOOK_AHEAD, round: 2, guesses: 4, turns: 0, budget: 2000 };

const SEARCHED = new Set<number>([M.SELECT_IDLECMD, M.SELECT_BATTLECMD, M.SELECT_CHAIN]);
const MORE = new Set<number>([M.SELECT_CARD, M.SELECT_TRIBUTE, M.SELECT_POSITION, M.SELECT_EFFECTYN, M.SELECT_YESNO, M.SELECT_OPTION]);
/** Decisions a copy plays on at most before it's scored. */
const HORIZON = 160;

interface Copy {
    duel: DuelSession;
    answer: OcgResponse | null;
    mem: [PlayerMemory, PlayerMemory];
    pending: Pending | null;
    move: number;
    decisions: number;
    value: number | null;
    failed: boolean;
}
type Waiting = { readonly m: OcgMessage; readonly team: Team };
const turnOf = (d: DuelSession) => (d as unknown as { turn: number }).turn;

export class LookAhead {
    /** Whether to look ahead at all now (a browser first fetches the scripts of the cards it may guess); if not, the net alone plays. */
    ready = true;
    /** A position met while it wasn't ready, to try the graphics chip on. */
    sample: Obs | null = null;
    readonly stats = { asked: 0, searched: 0, changed: 0, guesses: 0, ms: 0, late: 0, runs: 0 };
    private readonly forks = new Forks();
    private readonly rand: () => number;

    /**
     * `mover`: a smaller, faster net that plays the copies on, if there is one; `policy` chooses the moves tried and judges where the copies end.
     * `leave`: asked now and then while it thinks; true makes it answer at once with what it has (the player left the game).
     */
    constructor(readonly plain: NetBot, readonly policy: Policy, private readonly table: FeatureTable, /** (The worker changes it to what the device can do.) */ public opts: LookAheadOptions = LOOK_AHEAD, private readonly leave: () => boolean = () => false, seed?: number, private readonly mover: Policy = policy) {
        this.rand = rng(seed ?? Math.floor(Math.random() * 2 ** 31));
    }

    async answer(m: OcgMessage, duel: DuelSession, team: Team, key?: string): Promise<OcgResponse> {
        const within = this.opts.more && MORE.has(m.type);
        if (!this.ready || !(within || SEARCHED.has(m.type))) {
            if (!this.ready && SEARCHED.has(m.type)) this.sample ??= observe(duel, team, m, null, this.plain.memoryOf(duel, key)[team], this.table).obs;
            return this.plain.answer(m, duel, team, key);
        }
        const mem = this.plain.memoryOf(duel, key)[team];
        const root = observe(duel, team, m, null, mem, this.table);
        if (root.options.length <= 1 && !within) return this.plain.answer(m, duel, team, key);
        const win = await this.plain.winNow(m, duel, team, key);
        if (win) return win;
        // (Cards picked one after another: each pick is looked at, given those before it, all within one decision's time.)
        const end = performance.now() + this.opts.budget;
        let built = root, pending: Pending | null = null;
        for (let guard = 0; guard < 64; guard++) {
            const best = built.options.length > 1 ? await this.choose(m, duel, team, built, mem, pending, end) : 0;
            const r = applyChoice(m, built, best, pending, mem);
            if ('answer' in r) return r.answer;
            pending = r.pending;
            built = observe(duel, team, m, pending, mem, this.table);
        }
        return this.plain.answer(m, duel, team, key);
    }

    /** The option to play: the net's own, or one that did better in the copies. */
    private async choose(m: OcgMessage, duel: DuelSession, team: Team, root: ReturnType<typeof observe>, mem: PlayerMemory, pending: Pending | null, end: number): Promise<number> {
        this.stats.asked++;
        const [ev] = await this.policy.evaluate([root.obs]);
        const lg = commonSense(skipCancelled(ev!.logits, root.options, duel.view(team), (code) => cardRows()[String(code)]?.type ?? 0), root.options, m, duel, team, mem), order = [...lg.keys()].sort((a, b) => lg[b]! - lg[a]!), own = order[0]!;
        const { k, minOdds, round, guesses, z, zStop } = this.opts;
        let rivals = order.slice(1, k).filter((i) => lg[i]! - lg[own]! >= Math.log(minOdds)), best = own;
        if (rivals.length && this.ready && performance.now() < end) {
            const started = performance.now();
            this.stats.searched++;
            const diffs = new Map<number, number[]>(rivals.map((i) => [i, []]));
            /** How far ahead of the net's own move, and the standard error (a little added: few guesses can agree by luck). */
            const ahead = (i: number) => {
                const d = diffs.get(i)!, n = d.length;
                if (!n) return { mean: 0, se: Infinity };
                const mean = d.reduce((a, b) => a + b, 0) / n;
                return { mean, se: Math.sqrt((d.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1) + 0.02) / n) };
            };
            for (let done = 0; done < guesses && rivals.length; done += round) {
                const t0 = performance.now(), scores = await this.tryMoves(duel, team, m, root, mem, pending, [own, ...rivals], round, end).catch((e: unknown) => {
                    // (The graphics chip was taken away, or memory ran out: the net plays on alone.)
                    console.warn('The bot stops looking ahead.', e);
                    this.ready = false;
                    return null;
                });
                if (!scores) {
                    this.stats.late++;
                    break;
                }
                this.stats.guesses += round;
                for (const i of rivals) scores.get(i)!.forEach((s, g) => {
                    const base = scores.get(own)![g];
                    if (s !== null && base !== null && base !== undefined) diffs.get(i)!.push(s - base);
                });
                if (rivals.some((i) => { const a = ahead(i); return a.mean > zStop * a.se; })) break;
                rivals = rivals.filter((i) => { const a = ahead(i); return a.mean + a.se > 0; });
                // (Not time for another round like this one.)
                if (performance.now() + (performance.now() - t0) > end) break;
            }
            let most = 0;
            for (const i of diffs.keys()) {
                const a = ahead(i), sure = a.mean - z * a.se;
                if (diffs.get(i)!.length > 1 && sure > most) {
                    most = sure;
                    best = i;
                }
            }
            if (best !== own) this.stats.changed++;
            this.stats.ms += performance.now() - started;
        }
        return best;
    }

    /** Each move's score at each of `guesses` guesses (null: that copy failed); null if time ran out on the way. */
    private async tryMoves(duel: DuelSession, team: Team, m: OcgMessage, root: ReturnType<typeof observe>, mem: PlayerMemory, pending: Pending | null, moves: number[], guesses: number, end: number): Promise<Map<number, (number | null)[]> | null> {
        await this.forks.ready(guesses * moves.length);
        const belief = beliefOf(duel, team), startTurn = turnOf(duel), copies: { c: Copy; g: number }[] = [];
        try {
            for (let g = 0; g < guesses; g++) {
                const seed = Math.floor(this.rand() * 2 ** 31);
                // The first copy with this guess is the pattern for the other moves' (made before any of them plays).
                let pattern: DuelSession | null = null;
                for (const move of moves) {
                    const c = this.copyOf(pattern ?? duel, duel, team, m, move, mem, pattern ? null : safeGuess(guessScript(duel, team, belief, rng(seed)), team, m));
                    if (!c) continue;
                    pattern ??= c.duel;
                    copies.push({ c, g });
                }
            }
            for (const { c } of copies) {
                const r = applyChoice(m, root, c.move, pending, c.mem[team]);
                if ('answer' in r) this.play(c, r.answer);
                else c.pending = r.pending;
            }
            const atLeaf = (c: Copy) => c.decisions >= HORIZON || turnOf(c.duel) > startTurn + this.opts.turns;
            for (let n = 0; n < HORIZON * 2; n++) {
                const asks: { c: Copy; w: Waiting; leaf: boolean; built: ReturnType<typeof observe> }[] = [];
                let live = 0;
                for (const { c } of copies) {
                    if (c.failed || c.value !== null) continue;
                    live++;
                    // (By plain play a copy goes straight on to where it's judged.)
                    if (this.opts.by === 'plain') for (let w = c.duel.botQuestion; w && !c.failed && !c.duel.result && !atLeaf(c); w = c.duel.botQuestion) this.play(c, heuristicAnswer(w.m, c.duel, w.team));
                    if (c.failed) continue;
                    const over = c.duel.result;
                    if (over) {
                        c.value = over.winner === null ? 0 : over.winner === team ? 1 : -1;
                        continue;
                    }
                    const w = c.duel.botQuestion;
                    if (!w) {
                        c.failed = true;
                        continue;
                    }
                    const leaf = atLeaf(c);
                    if (!leaf && !netAnswers(w.m)) {
                        this.play(c, heuristicAnswer(w.m, c.duel, w.team));
                        continue;
                    }
                    try {
                        const built = observe(c.duel, w.team, w.m, c.pending, c.mem[w.team], this.table);
                        if (built.options.length) asks.push({ c, w, leaf, built });
                        else c.failed = true;
                    } catch {
                        c.failed = true;
                    }
                }
                if (!live) break;
                if (!asks.length) continue;
                // (Each net its own questions, together; the answers back in the asks' order.)
                const evs = new Array<Evaluated>(asks.length);
                this.stats.runs++;
                for (const judge of [true, false]) {
                    const mine = [...asks.keys()].filter((i) => asks[i]!.leaf === judge);
                    (await (judge ? this.policy : this.mover).evaluate(mine.map((i) => asks[i]!.built.obs))).forEach((e, j) => (evs[mine[j]!] = e));
                }
                asks.forEach(({ c, w, leaf, built }, i) => {
                    if (leaf) {
                        c.value = w.team === team ? evs[i]!.value : -evs[i]!.value;
                        return;
                    }
                    const lg = evs[i]!.logits;
                    let index = 0;
                    for (let j = 1; j < lg.length; j++) if (lg[j]! > lg[index]!) index = j;
                    const r = applyChoice(w.m, built, index, c.pending, c.mem[w.team]);
                    if ('pending' in r) c.pending = r.pending;
                    else {
                        c.pending = null;
                        this.play(c, r.answer);
                    }
                });
                if (performance.now() > end) return null;
                // (A breath, so a message to the worker can come in.)
                if (n % 4 === 3) {
                    await new Promise((r) => setTimeout(r, 0));
                    if (this.leave()) return null;
                }
            }
            const out = new Map<number, (number | null)[]>(moves.map((i) => [i, new Array<number | null>(guesses).fill(null)]));
            for (const { c, g } of copies) if (!c.failed && c.value !== null) out.get(c.move)![g] = c.value;
            return out;
        } finally {
            for (const { c } of copies) this.forks.release(c.duel);
        }
    }

    /** A copy of `from` (the duel, or a copy of it with its guess made) for `move`; `script`: the guess to make in it. */
    private copyOf(from: DuelSession, duel: DuelSession, team: Team, m: OcgMessage, move: number, mem: PlayerMemory, script: string | null): Copy | null {
        const c: Copy = { duel: null as unknown as DuelSession, answer: null, mem: [newMemory(), newMemory()], pending: null, move, decisions: 0, value: null, failed: false };
        c.mem[team] = { ...mem };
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
        if (w && w.team === team && w.m.type === m.type && EventLog.of(copy) && (script === null || copy.runScript(script))) return c;
        this.forks.release(copy);
        return null;
    }

    private play(c: Copy, answer: OcgResponse) {
        c.answer = answer;
        c.decisions++;
        try {
            c.duel.botThink();
        } catch {
            c.failed = true;
        }
    }
}

/**
 * The guess, less what an effect under way may already hold on to. The guess turns cards into others where they lie: asked in
 * the middle of an effect ("which card from your Deck?", "Special Summon?"), the very cards on offer would become other cards.
 * So then the player's own Deck keeps its cards (shuffled where none of them is on offer: its real order would show the next
 * draws), and so do the rival's hand and Deck when cards there are on offer (the player sees those).
 */
export function safeGuess(script: string, team: Team, m: OcgMessage): string {
    if (SEARCHED.has(m.type)) return script;
    const lines = script.split('\n'), at = lines.findIndex((l) => l.includes(`Duel.GetFieldGroup(${team},LOCATION_DECK,0)`));
    if (at < 0) throw new Error('The guess has no own Deck to leave alone');
    const offered = 'selects' in m ? (m.selects as { controller?: number; location?: number }[]) : [];
    const has = (of: number, loc: number) => offered.some((c) => c.controller === of && ((c.location ?? 0) & loc) !== 0);
    const kept = lines.slice(0, at).filter((l) => !(has(1 - team, 2) && l.includes('LOCATION_HAND')) && !(has(1 - team, 1) && l.includes('LOCATION_DECK')));
    // The Deck's real order would show the player its next draws: its cards change places, as in any guess (the engine allows no
    // shuffling here), but for those the question names, which an effect may be holding ("Special Summon it in which position?").
    if (!has(team, 1)) {
        const code = 'code' in m ? Number(m.code) || 0 : 0;
        const order = /P=(\{[\d,]*\})/.exec(lines[at + 1] ?? '')?.[1];
        if (!order) throw new Error('The guess has no order for the own Deck');
        kept.push(`local g=Duel.GetMatchingGroup(function(c) return c:GetOriginalCode()~=${code} end,${team},LOCATION_DECK,0,nil) local codes={} for c in aux.Next(g) do codes[#codes+1]=c:GetOriginalCode() end`,
            `local out={} for _,p in ipairs(${order}) do if codes[p] then out[#out+1]=codes[p] end end each(g,out)`);
    }
    return kept.join('\n');
}
