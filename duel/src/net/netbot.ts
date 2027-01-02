import { OcgMessageType as M, OcgResponseType as R, type OcgMessage, type OcgResponse } from 'ocgcore-wasm';
import { heuristicAnswer } from '../bot';
import type { DuelSession, Team } from '../session';
import type { FeatureTable } from './data';
import { EventLog } from './events';
import { applyChoice, netAnswers, newMemory, observe, type Pending, type PlayerMemory } from './obs';
import { skipCancelled } from './cancelled';
import { commonSense, shakerPair } from './sense';
import { overlook } from './overlook';
import { sample, type Policy } from './policy';
import type { WinSearch } from './win-search';
import { cardRows, rng } from './data';

const ORDEAL = 39537362;
/** What a card in a hand is when nothing is known of it: a Monster, a Spell or a Trap (1,071 hands of built decks). */
const HELD = [0.77, 0.15, 0.08];
/**
 * "Is it a Monster, a Spell or a Trap?" about a card picked at random from the rival's hand (Ordeal of a Traveler). The net
 * sees three choices without their names, so this is reckoned instead: the cards it has seen in that hand and that haven't
 * left it since, and the usual odds for the others. A hand of one card that was shown before is no guess at all.
 */
export function guessKind(m: OcgMessage, duel: DuelSession): OcgResponse | null {
    if (m.type !== M.SELECT_OPTION || m.options[0] !== 70n || duel.chain.at(-1)?.code !== ORDEAL) return null;
    const team = m.player as Team, size = duel.view(team).opp.hand.length, odds = [0, 0, 0];
    let unknown = size;
    for (const k of EventLog.of(duel)?.hands[team].known ?? []) {
        const type = cardRows()[String(k.code)]?.type ?? 0;
        if (!type || unknown <= 0) continue;
        // (Cards that left the hand unseen since may have been this one.)
        const still = Math.min(unknown, size / (size + k.unseen));
        odds[type & 1 ? 0 : type & 2 ? 1 : 2]! += still;
        unknown -= still;
    }
    const all = odds.map((o, i) => o + unknown * HELD[i]!);
    return { type: R.SELECT_OPTION, index: all.indexOf(Math.max(...all)) };
}

/** The two Attributes for an Earthshaker of its own: the pair that's best after the rival's pick. */
function nameTwo(m: OcgMessage, duel: DuelSession): OcgResponse | null {
    if (m.type !== M.ANNOUNCE_ATTRIB || m.count !== 2 || duel.chain.at(-1)?.code !== 60866277) return null;
    const best = shakerPair(duel, m.player as Team, Number(m.available));
    return best && { type: R.ANNOUNCE_ATTRIB, attributes: best.pair as never };
}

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
        const guess = guessKind(m, duel) ?? nameTwo(m, duel);
        if (guess) return guess;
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
                const seen = overlook(commonSense(skipCancelled(ev!.logits, built.options, duel.view(team), type), built.options, m, duel, team, mem[team]), built.options, this.misses, this.salt + team, (duel as unknown as { turn: number }).turn, type);
                index = sample(seen, this.rand, this.temperature, this.floor).index;
            }
            const r = applyChoice(m, built, index, pending, mem[team]);
            if ('answer' in r) return r.answer;
            pending = r.pending;
        }
        return heuristicAnswer(m, duel, team);
    }
}
