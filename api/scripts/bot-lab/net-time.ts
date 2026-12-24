// Bot lab: how long the trained bot's net takes in the browser's runtime (WebAssembly, one thread), by how many positions at once.
//   ENGINE_DATA=... npx tsx scripts/bot-lab/net-time.ts [net.onnx ...]
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { OcgMessage, OcgResponse } from 'ocgcore-wasm';
import { DUELISTS, duelistDeck } from '@ygo/shared';
import { heuristicAnswer } from '@ygo/duel/bot';
import { loadNetData, setNetCardRows, useNetData } from '@ygo/duel/net/data';
import { EventLog } from '@ygo/duel/net/events';
import { netAnswers, newMemory, observe } from '@ygo/duel/net/obs';
import { OnnxPolicy } from '@ygo/duel/net/policy';
import { DUEL_RULES, DuelSession, type Team } from '@ygo/duel/session';
import { findDataDir, loadEngine } from '../../src/duel/engine';

const engine = await loadEngine(), dir = path.resolve(import.meta.dirname, '../../../web/public/bot'), runtime = 'onnxruntime-web/wasm', ort = await import(runtime);
ort.env.wasm.numThreads = 1;
const bin = readFileSync(path.join(dir, 'taught-00240.bin')), data = loadNetData(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer);
setNetCardRows(JSON.parse(readFileSync(path.join(findDataDir(), 'cards.json'), 'utf-8')));
useNetData(data);
type Obs = ReturnType<typeof observe>['obs'];
const seen: Obs[] = [], decks = DUELISTS.slice(0, 2).map((d) => duelistDeck(d, d.eras[0]!.id).deck), enough = new Error('enough');
let obsMs = 0;
const answerer = (m: OcgMessage, d: DuelSession, t: Team): OcgResponse => {
    if (seen.length >= 96) throw enough;
    if (netAnswers(m)) { const t0 = performance.now(), b = observe(d, t, m, null, newMemory(), data.table); obsMs += performance.now() - t0; if (b.options.length > 1) seen.push(b.obs); }
    return heuristicAnswer(m, d, t);
};
const duel = new DuelSession(engine, { seed: ['5', '6', '7', '8'], mode: 'MR3', decks, names: ['a', 'b'], bots: [true, true], rules: DUEL_RULES } as never, { answerer, unwatched: true });
EventLog.attach(duel);
try { duel.start(); } catch (e) { if (e !== enough) throw e; }
console.log(`${seen.length} positions, reading one takes ${(obsMs / seen.length).toFixed(1)} ms`);
const base = new Map<number, number>();
for (const file of process.argv.slice(2).length ? process.argv.slice(2) : [path.join(dir, 'taught-00240.onnx')]) {
    const session = await ort.InferenceSession.create(new Uint8Array(readFileSync(file)), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }), policy = new OnnxPolicy('x', ort, session, data.table);
    await policy.evaluate(seen.slice(0, 4));
    const line: string[] = [];
    let same = 0, off = 0;
    for (const b of [1, 6, 16]) {
        const n = Math.floor(seen.length / b), t0 = performance.now();
        for (let i = 0; i < n; i++) {
            const r = await policy.evaluate(seen.slice(i * b, (i + 1) * b));
            if (b === 6) r.forEach((x, j) => {
                const best = x.logits.indexOf(Math.max(...x.logits)), k = i * b + j;
                if (!base.has(k)) base.set(k, best + x.value / 10);
                const was = base.get(k)!, move = Math.round(was);
                if (move === best) same++;
                off += Math.abs((was - move) * 10 - x.value);
            });
        }
        line.push(`${b} at once: ${((performance.now() - t0) / n / b).toFixed(1)} ms each`);
    }
    console.log(`${path.basename(file)}: ${line.join(', ')}; same move as the first ${same} of 96, value off by ${(off / 96).toFixed(3)}`);
}
process.exit(0);
