import type { OcgMessage, OcgResponse } from 'ocgcore-wasm';
import { heuristicAnswer } from '../bot';
import type { DuelSession, Team } from '../session';
import type { FeatureTable } from './data';
import { applyChoice, netAnswers, newMemory, observe, type Pending, type PlayerMemory } from './obs';
import { skipCancelled } from './cancelled';
import { overlook } from './overlook';
import { sample, type Policy } from './policy';
import type { WinSearch } from './win-search';
import { cardRows, rng } from './data';

/*
 * A trained snapshot as a duel opponent: answers one engine question at a time (a multi-card pick is
 * made as its run of single picks inside one call): the hard bot (web/src/lib/duel/net-bot.ts).
 *
 * This folder is a copy of the self-play repo's (ygo-selfplay src/obs.ts, events.ts, announce.ts,
 * netbot.ts, policy.ts), with its data read from one file (data.ts). The net reads the game through
 * obs.ts exactly as it learned to: change these only together with the self-play repo, and check
 * with its scripts/app-bot-check.ts that the two still answer alike.
 */
export class NetBot {
    /** Per duel (by the duel, or by a key when the duel is rebuilt for each answer), what each player did this turn. */
    private memory = new WeakMap<DuelSession, [PlayerMemory, PlayerMemory]>();
    private keyed = new Map<string, [PlayerMemory, PlayerMemory]>();
    private readonly rand: () => number;
    /** Which cards it overlooks when (overlook.ts). */
    private readonly salt: number;

    constructor(private readonly policy: Policy, private readonly table: FeatureTable, private readonly temperature = 0, seed?: number, private readonly floor = 0,
        /** How likely it overlooks a Spell or Trap in a turn. */ private readonly misses = 0,
        /** Looks for a win this turn first. */ readonly wins: WinSearch | null = null) {
        this.rand = rng(seed);
        this.salt = Math.floor(this.rand() * 2 ** 31);
    }

    /** What each player did this turn in this duel (by the duel, or by `key`). */
    memoryOf(duel: DuelSession, key?: string): [PlayerMemory, PlayerMemory] {
        let mem = key ? this.keyed.get(key) : this.memory.get(duel);
        if (!mem) {
            mem = [newMemory(), newMemory()];
            if (key) {
                if (this.keyed.size > 200) this.keyed.delete(this.keyed.keys().next().value!);
                this.keyed.set(key, mem);
            } else this.memory.set(duel, mem);
        }
        return mem;
    }

    /** The first move of a line that wins this turn, if there is one that works more often than the net expects to win anyway. */
    async winNow(m: OcgMessage, duel: DuelSession, team: Team, key?: string): Promise<OcgResponse | null> {
        const mem = this.memoryOf(duel, key)[team], line = await this.wins?.find(duel, team, m, mem);
        if (!line || line.odds < 0.5) return null;
        const [ev] = await this.policy.evaluate([observe(duel, team, m, null, { ...mem }, this.table).obs]);
        return line.odds >= (1 + ev!.value) / 2 ? this.wins!.take(duel, team, m, mem, line) : null;
    }

    async answer(m: OcgMessage, duel: DuelSession, team: Team, key?: string): Promise<OcgResponse> {
        if (!netAnswers(m)) return heuristicAnswer(m, duel, team);
        const win = await this.winNow(m, duel, team, key);
        if (win) return win;
        const mem = this.memoryOf(duel, key);
        let pending: Pending | null = null;
        for (let guard = 0; guard < 64; guard++) {
            const built = observe(duel, team, m, pending, mem[team], this.table);
            let index = 0;
            if (built.options.length > 1) {
                const [ev] = await this.policy.evaluate([built.obs]);
                const type = (code: number) => cardRows()[String(code)]?.type ?? 0;
                const seen = overlook(skipCancelled(ev!.logits, built.options, duel.view(team), type), built.options, this.misses, this.salt + team, (duel as unknown as { turn: number }).turn, type);
                index = sample(seen, this.rand, this.temperature, this.floor).index;
            }
            const r = applyChoice(m, built, index, pending, mem[team]);
            if ('answer' in r) return r.answer;
            pending = r.pending;
        }
        return heuristicAnswer(m, duel, team);
    }
}
