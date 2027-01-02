// Deck lab: many duels at once with the trained bot (the one players meet, duel/src/net) on both sides, its net on the
// graphics card: the decisions of all waiting duels go to it together. The runtime for that, onnxruntime-node, comes from
// the self-play project next to this repo (SELFPLAY=<its folder> if it's elsewhere).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { OcgMessage, OcgResponse } from 'ocgcore-wasm';
import type { DuelModeId } from '@ygo/shared';
import { botAnswer } from '@ygo/duel/bot';
import type { Engine } from '@ygo/duel/engine';
import { loadNetData, setNetCardRows, useNetData } from '@ygo/duel/net/data';
import { EventLog } from '@ygo/duel/net/events';
import { NetBot } from '@ygo/duel/net/netbot';
import type { Obs } from '@ygo/duel/net/obs';
import { OnnxPolicy, type Evaluated, type OrtLike, type Policy } from '@ygo/duel/net/policy';
import { DUEL_RULES, DuelSession, type Team } from '@ygo/duel/session';
import { findDataDir } from '../../src/duel/engine';

const NET = 'rivals-00001', bot = path.resolve(import.meta.dirname, '../../../web/public/bot');
const selfplay = process.env.SELFPLAY ?? path.resolve(import.meta.dirname, '../../../../ygo-selfplay');

/** Every decision asked for in the same moment goes to the net as one run, filled up to a power of two (a new size costs the card a fresh plan). */
class Together implements Policy {
    readonly name = NET;
    private queue: { obs: Obs[]; done: (e: Evaluated[]) => void; failed: (e: unknown) => void }[] = [];
    private busy = false;
    constructor(private readonly inner: Policy, private readonly most = 64) {}
    evaluate(obs: Obs[]): Promise<Evaluated[]> {
        return new Promise((done, failed) => {
            this.queue.push({ obs, done, failed });
            if (!this.busy) setImmediate(() => void this.run());
        });
    }
    private async run() {
        if (this.busy || !this.queue.length) return;
        this.busy = true;
        const q = this.queue.splice(0, this.most);
        try {
            const all = q.flatMap((x) => x.obs), size = 2 ** Math.ceil(Math.log2(all.length));
            const ev = await this.inner.evaluate([...all, ...Array<Obs>(size - all.length).fill(all[0]!)]);
            let i = 0;
            for (const x of q) { x.done(ev.slice(i, i + x.obs.length)); i += x.obs.length; }
        } catch (e) {
            for (const x of q) x.failed(e);
        }
        this.busy = false;
        if (this.queue.length) setImmediate(() => void this.run());
    }
}

export type Play = (decks: [{ main: number[]; extra: number[] }, { main: number[]; extra: number[] }], mode: DuelModeId, seed: [string, string, string, string]) => Promise<Team | null>;

/** The net players meet, on the graphics card, and the card data it reads. */
export async function netPolicy() {
    const ort = createRequire(path.join(selfplay, 'package.json'))('onnxruntime-node') as OrtLike & { InferenceSession: { create(file: string, o: object): Promise<never> } };
    const bin = readFileSync(path.join(bot, `${NET}.bin`)), data = loadNetData(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer);
    setNetCardRows(JSON.parse(readFileSync(path.join(findDataDir(), 'cards.json'), 'utf-8')) as Parameters<typeof setNetCardRows>[0]);
    useNetData(data);
    const session = await ort.InferenceSession.create(path.join(bot, `${NET}.onnx`), { executionProviders: ['dml', 'cpu'], enableMemPattern: false, executionMode: 'sequential', graphOptimizationLevel: 'all', intraOpNumThreads: 1, logSeverityLevel: 3, extra: { session: { intra_op: { allow_spinning: '0' } } } });
    return { policy: new Together(new OnnxPolicy(NET, ort, session, data.table)), table: data.table };
}

/** `watch` sees every answer before it's given. */
export async function netPilot(engine: Engine, watch?: (m: OcgMessage, duel: DuelSession, team: Team, answer: OcgResponse) => void, started?: (duel: DuelSession) => void): Promise<Play> {
    const { policy, table } = await netPolicy();
    const net = new NetBot(policy, table, 0);
    return async (decks, mode, seed) => {
        let next: OcgResponse | null = null;
        const duel = new DuelSession(engine, { seed, mode, decks, names: ['A', 'B'], bots: [true, true], botLevel: 'plain', rules: DUEL_RULES } as never,
            { pauseForBot: true, unwatched: true, answerer: (m: OcgMessage, d: DuelSession, t: Team) => { const a = next; next = null; return a ?? botAnswer(m, d, t); } });
        try {
            started?.(duel);
            EventLog.attach(duel);
            duel.start();
            for (let n = 0; n < 4000 && duel.botToThink; n++) {
                const q = duel.botQuestion!;
                next = await net.answer(q.m, duel, q.team);
                watch?.(q.m, duel, q.team, next);
                duel.botThink();
            }
            return duel.result?.winner ?? null;
        } finally {
            duel.destroy();
        }
    };
}
