import { readFileSync } from 'node:fs';
import path from 'node:path';
import { OcgMessageType as M, type OcgResponse } from 'ocgcore-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { DUELISTS, duelistDeck } from '@ygo/shared';
import { heuristicAnswer } from '@ygo/duel/bot';
import { beliefOf, guessScript, rng } from '@ygo/duel/bot-belief';
import type { Engine } from '@ygo/duel/engine';
import { loadNetData, setNetCardRows, useNetData, type FeatureTable } from '@ygo/duel/net/data';
import { EventLog } from '@ygo/duel/net/events';
import { Forks } from '@ygo/duel/net/forks';
import { LIGHT, LookAhead, LOOK_AHEAD, safeGuess, type LookAheadOptions } from '@ygo/duel/net/look-ahead';
import { NetBot } from '@ygo/duel/net/netbot';
import type { Policy } from '@ygo/duel/net/policy';
import { DUEL_RULES, DuelSession } from '@ygo/duel/session';
import { engineDataAvailable, findDataDir, loadEngine } from '../src/duel/engine';

// The trained bot's look-ahead, with a stand-in for the net (every move as likely as the next, a level position):
// what it does to the game, not how well it plays (scripts/bot-lab/look-ahead.ts measures that).
describe.skipIf(!engineDataAvailable())('the trained bot looking ahead', () => {
    let engine: Engine, table: FeatureTable, asked = 0;
    const policy = { evaluate: async (batch: { nOpt: number }[]) => { asked += batch.length; return batch.map((o) => ({ logits: new Float32Array(o.nOpt), value: 0 })); } } as unknown as Policy;
    beforeAll(async () => {
        engine = await loadEngine();
        const bin = readFileSync(path.resolve(__dirname, '../../web/public/bot/taught-00240.bin'));
        const data = loadNetData(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer);
        useNetData(data);
        setNetCardRows(JSON.parse(readFileSync(path.join(findDataDir(), 'cards.json'), 'utf-8')) as Parameters<typeof setNetCardRows>[0]);
        table = data.table;
    });
    /** A duel some turns in, played on by `bot` (both seats) for `questions` of its questions. */
    async function play(opts: Partial<LookAheadOptions>, questions: number, leave?: () => boolean, net = policy) {
        const look = new LookAhead(new NetBot(policy, table), net, table, { ...LOOK_AHEAD, ...opts }, leave, 7);
        let next: OcgResponse | null = null;
        const [a, b] = [DUELISTS[0]!, DUELISTS[1]!].map((d) => duelistDeck(d, d.eras[0]!.id).deck);
        const duel = new DuelSession(engine, { seed: ['31', '41', '59', '26'], mode: 'MR3', decks: [a, b], names: ['A', 'B'], bots: [true, true], rules: DUEL_RULES } as never,
            { pauseForBot: true, unwatched: true, answerer: () => { const x = next!; next = null; return x; } });
        EventLog.attach(duel);
        duel.start();
        const see = () => JSON.stringify([duel.view(0), duel.view(1), duel.answers.length], (_, v: unknown) => (typeof v === 'bigint' ? String(v) : v));
        for (let n = 0; n < 60 && duel.botToThink && duel.view(0).turn < 4; n++) {
            const q = duel.botQuestion!;
            next = heuristicAnswer(q.m, duel, q.team);
            duel.botThink();
        }
        let longest = 0;
        for (let n = 0; n < questions && duel.botToThink; n++) {
            const q = duel.botQuestion!, before = see(), t0 = performance.now();
            const answer = await look.answer(q.m, duel, q.team);
            longest = Math.max(longest, performance.now() - t0);
            expect(see()).toBe(before);
            expect(duel.botQuestion).toBe(q);
            next = answer;
            duel.botThink();
        }
        duel.destroy();
        return { stats: look.stats, longest, ready: look.ready };
    }

    it('tries moves in copies and leaves the duel as it was', async () => {
        for (const by of ['net', 'plain'] as const) {
            const { stats } = await play({ by, guesses: 2, budget: 60_000 }, 12);
            expect(stats.searched).toBeGreaterThan(0);
            expect(stats.guesses).toBeGreaterThan(0);
            expect(stats.late).toBe(0);
        }
    }, 60_000);
    it('looks at the questions within an effect or a summon too, when asked to', async () => {
        const [some, all] = [await play({ guesses: 2, budget: 60_000 }, 40), await play({ guesses: 2, budget: 60_000, more: true }, 40)].map((x) => x.stats);
        expect(all!.searched).toBeGreaterThan(some!.searched);
        expect(all!.late).toBe(0);
    }, 60_000);
    it('can guess at the hidden cards in the middle of any effect, and stays at the question', async () => {
        const [a, b] = [DUELISTS[0]!, DUELISTS[1]!].map((d) => duelistDeck(d, d.eras[0]!.id).deck), forks = new Forks(), kinds = new Map<number, number>();
        for (let seed = 1; seed <= 6; seed++) {
            let next: OcgResponse | null = null;
            const duel = new DuelSession(engine, { seed: [`${seed}`, '41', '59', '26'], mode: 'MR3', decks: [a, b], names: ['A', 'B'], bots: [true, true], rules: DUEL_RULES } as never,
                { pauseForBot: true, unwatched: true, answerer: () => { const x = next!; next = null; return x; } });
            EventLog.attach(duel);
            duel.start();
            await forks.ready(1);
            for (let n = 0; n < 250 && duel.botToThink; n++) {
                const q = duel.botQuestion!;
                if (![M.SELECT_IDLECMD, M.SELECT_BATTLECMD, M.SELECT_CHAIN].includes(q.m.type as never)) {
                    const c = forks.copy(duel, { answerer: () => { throw new Error('asked'); }, pauseForBot: true, unwatched: true }, true)!;
                    expect(c.runScript(safeGuess(guessScript(duel, q.team, beliefOf(duel, q.team), rng(n)), q.team, q.m))).toBe(true);
                    expect(c.botQuestion?.m.type).toBe(q.m.type);
                    kinds.set(q.m.type, (kinds.get(q.m.type) ?? 0) + 1);
                    forks.release(c);
                }
                next = heuristicAnswer(q.m, duel, q.team);
                duel.botThink();
            }
            duel.destroy();
        }
        expect(kinds.size).toBeGreaterThan(2);
    }, 60_000);
    it("doesn't know how the real coins and shuffles to come fall", async () => {
        const [a, b] = [DUELISTS[0]!, DUELISTS[1]!].map((d) => duelistDeck(d, d.eras[0]!.id).deck), forks = new Forks();
        const duel = new DuelSession(engine, { seed: ['31', '41', '59', '26'], mode: 'MR3', decks: [a, b], names: ['A', 'B'], bots: [true, true], rules: DUEL_RULES } as never, { pauseForBot: true, unwatched: true });
        EventLog.attach(duel);
        duel.start();
        await forks.ready(1);
        const { team } = duel.botQuestion!;
        const coins = (d: DuelSession) => Array.from({ length: 40 }, () => (d.runScript('assert(Duel.GetRandomNumber(0,1)==1)') ? 1 : 0)).join('');
        const guessed = [1, 2, 3].map((seed) => {
            const c = forks.copy(duel, { answerer: () => { throw new Error('asked'); }, pauseForBot: true, unwatched: true }, true)!;
            expect(c.runScript(guessScript(duel, team, beliefOf(duel, team), rng(seed)))).toBe(true);
            const got = coins(c);
            forks.release(c);
            return got;
        });
        expect(new Set([...guessed, coins(duel)]).size).toBe(4);
        duel.destroy();
    }, 60_000);
    it('asks the net far less the light way, for slower devices', async () => {
        const cost = async (opts: LookAheadOptions) => {
            asked = 0;
            const { stats } = await play({ ...opts, budget: 60_000 }, 12);
            expect(stats.searched).toBeGreaterThan(0);
            return asked / stats.searched;
        };
        expect(await cost(LIGHT)).toBeLessThan(0.5 * (await cost(LOOK_AHEAD)));
    }, 60_000);
    it('stops when its time is up, and at once when the player has left', async () => {
        expect((await play({ by: 'net', budget: 0 }, 6)).stats).toMatchObject({ changed: 0, guesses: 0 });
        const left = (await play({ by: 'net', budget: 60_000 }, 6, () => true)).stats;
        expect(left.late).toBe(left.searched);
    }, 60_000);
    it('plays on without looking ahead when many answers at once fail', async () => {
        const lost = { evaluate: (batch: never[]) => (batch.length > 1 ? Promise.reject(new Error('device lost')) : policy.evaluate(batch)) } as unknown as Policy;
        const { stats, ready } = await play({ by: 'net', budget: 60_000 }, 12, undefined, lost);
        expect(stats).toMatchObject({ searched: 1, changed: 0, late: 1 });
        expect(ready).toBe(false);
    }, 60_000);
    it('leaves the choice to the net until it is ready', async () => {
        const look = new LookAhead(new NetBot(policy, table), policy, table);
        look.ready = false;
        asked = 0;
        const [a, b] = [DUELISTS[0]!, DUELISTS[1]!].map((d) => duelistDeck(d, d.eras[0]!.id).deck);
        const duel = new DuelSession(engine, { seed: ['31', '41', '59', '26'], mode: 'MR3', decks: [a, b], names: ['A', 'B'], bots: [true, true], rules: DUEL_RULES } as never, { pauseForBot: true, unwatched: true });
        EventLog.attach(duel);
        duel.start();
        const q = duel.botQuestion!;
        await look.answer(q.m, duel, q.team);
        expect(look.stats.asked).toBe(0);
        expect(asked).toBeLessThanOrEqual(1);
        expect(look.sample).not.toBeNull();
        duel.destroy();
    });
});
