// Bot lab: the trained bot with its look-ahead (duel/src/net/look-ahead.ts) against the hand-made hard bot, and the trained bot
// without it on the same deals, both run as in the browser (ONNX Runtime's WebAssembly, one thread). Each deal is played both
// ways round. Prints each bot's score, the difference on the same deals, and how long the look-ahead thought.
//   ENGINE_DATA=... npx tsx scripts/bot-lab/look-ahead.ts --budget 2500 --minutes 10 --workers 6 [--rival plain] [--first 0] [--out file.jsonl]
// --chip <folder of onnxruntime-node>: many positions at once go to the graphics card, as they do in a browser with WebGPU.
// --mover small.onnx: a small net (ygo-selfplay learner/student.py) plays the copies on.
// --wins: it looks for a win this turn first (win-search.ts); --wins only: that alone, without the look-ahead.
// --turns 0: scored at the start of the rival's turn, not of its own next one.
// --rival plain: the look-ahead against the trained bot without it, instead of both against the hard bot.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { OcgMessage, OcgResponse } from 'ocgcore-wasm';
import { DUELISTS, duelistDeck } from '@ygo/shared';
import { botAnswer } from '@ygo/duel/bot';
import { loadNetData, setNetCardRows, useNetData } from '@ygo/duel/net/data';
import { EventLog } from '@ygo/duel/net/events';
import { LookAhead, LOOK_AHEAD } from '@ygo/duel/net/look-ahead';
import { NetBot } from '@ygo/duel/net/netbot';
import { WIN_SEARCH, WinSearch } from '@ygo/duel/net/win-search';
import { OnnxPolicy } from '@ygo/duel/net/policy';
import { DUEL_RULES, DuelSession, type Team } from '@ygo/duel/session';
import { findDataDir, loadEngine } from '../../src/duel/engine';

const { values: args } = parseArgs({ options: { net: { type: 'string', default: 'taught-00240' }, budget: { type: 'string', default: '2500' }, minutes: { type: 'string', default: '10' }, workers: { type: 'string', default: '6' },
    first: { type: 'string', default: '0' }, k: { type: 'string' }, odds: { type: 'string', default: String(LOOK_AHEAD.minOdds) }, by: { type: 'string', default: 'net' }, mover: { type: 'string' }, wins: { type: 'string' }, turns: { type: 'string', default: '1' }, chip: { type: 'string' }, round: { type: 'string' }, guesses: { type: 'string' }, rival: { type: 'string', default: 'hard' }, out: { type: 'string', default: 'look-ahead.jsonl' }, worker: { type: 'string' } } });
const out = path.resolve(args.out), until = Date.now() + 60_000 * Number(args.minutes);
interface Row { deal: number; seat: Team; bot: 'look' | 'plain'; score: number; turns: number; times: number[]; changed: number; searched: number; late: number; runs?: number; netMs?: number }

if (args.worker !== undefined) {
    const engine = await loadEngine(), dir = path.resolve(import.meta.dirname, '../../../web/public/bot');
    engine.simCore();
    while (!engine.simCore()) await new Promise((r) => setTimeout(r, 20));
    // (By a path the type check doesn't follow: the runtime is the web app's.)
    const runtime = 'onnxruntime-web/wasm', ort = await import(runtime);
    ort.env.wasm.numThreads = 1;
    const bin = readFileSync(path.join(dir, `${args.net}.bin`)), data = loadNetData(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer);
    setNetCardRows(JSON.parse(readFileSync(path.join(findDataDir(), 'cards.json'), 'utf-8')));
    useNetData(data);
    const session = await ort.InferenceSession.create(new Uint8Array(readFileSync(path.join(dir, `${args.net}.onnx`))), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    const small = args.mover ? new OnnxPolicy('small', ort, await ort.InferenceSession.create(new Uint8Array(readFileSync(args.mover)), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }), data.table) : undefined;
    const policy = new OnnxPolicy(args.net, ort, session, data.table), plain = new NetBot(policy, data.table);
    if (args.chip) {
        const node = await import(new URL(`file:///${args.chip}/dist/index.js`).href);
        policy.many = { ort: node, session: await node.InferenceSession.create(path.join(dir, `${args.net}.onnx`), { executionProviders: ['dml'], graphOptimizationLevel: 'all' }), from: 4 };
    }
    // (How much of the thinking is the net's.)
    let netMs = 0;
    const evaluate = policy.evaluate.bind(policy);
    policy.evaluate = async (b) => { const t0 = performance.now(), e = await evaluate(b); netMs += performance.now() - t0; return e; };
    const opts = { ...LOOK_AHEAD, minOdds: Number(args.odds), budget: Number(args.budget), by: args.by as 'net' | 'plain', turns: Number(args.turns), ...(args.k ? { k: Number(args.k) } : {}), ...(args.round ? { round: Number(args.round) } : {}), ...(args.guesses ? { guesses: Number(args.guesses) } : {}) };
    const decks = DUELISTS.flatMap((d) => d.eras.flatMap((e) => [`${d.id}:${e.id}`, ...(e.competitive ? [`${d.id}:${e.id}+`] : [])]).map((key) => duelistDeck(d, key.split(':')[1]!).deck));

    const play = async (deal: number, seat: Team, bot: 'look' | 'plain') => {
        const wins = args.wins ? new WinSearch(WIN_SEARCH, undefined, deal * 2 + seat) : null, net = wins ? new NetBot(policy, data.table, 0, undefined, 0, 0, wins) : plain;
        const look = new LookAhead(net, policy, data.table, opts, undefined, deal * 2 + seat, small);
        let next: OcgResponse | null = null;
        const duel = new DuelSession(engine, { seed: [String(90_000 + deal), '11400714819323198485', String(deal * 7 + 3), '2685821657736338717'], mode: 'MR3', decks: [decks[(deal * 7 + 3) % decks.length], decks[(deal * 11 + 8) % decks.length]], names: ['a', 'b'], bots: [true, true], botLevel: 'hard', rules: DUEL_RULES } as never,
            { pauseForBot: true, unwatched: true, answerer: (m: OcgMessage, d: DuelSession, t: Team) => { const a = next; next = null; return a ?? botAnswer(m, d, t); } });
        EventLog.attach(duel);
        duel.start();
        const times: number[] = [];
        netMs = 0;
        for (let n = 0; n < 6000 && duel.botToThink; n++) {
            const q = duel.botQuestion!, count = () => look.stats.searched + (wins?.stats.searched ?? 0), before = count(), t0 = performance.now();
            if (q.team === seat) next = await (bot === 'look' ? (args.wins === 'only' ? net : look) : plain).answer(q.m, duel, q.team);
            else if (args.rival === 'plain') next = await plain.answer(q.m, duel, q.team);
            if (count() > before) times.push(Math.round(performance.now() - t0));
            duel.botThink();
        }
        const w = duel.result?.winner ?? null;
        appendFileSync(out, JSON.stringify({ deal, seat, bot, score: w === null ? 0.5 : w === seat ? 1 : 0, turns: duel.view(0).turn, times, changed: look.stats.changed + (wins?.stats.found ?? 0), searched: look.stats.searched + (wins?.stats.searched ?? 0), late: look.stats.late + (wins?.stats.late ?? 0), runs: look.stats.runs, netMs: Math.round(netMs) } satisfies Row) + '\n');
        duel.destroy();
    };
    for (let deal = Number(args.first) + Number(args.worker); Date.now() < until; deal += Number(args.workers)) {
        for (const seat of [0, 1] as const) for (const bot of args.rival === 'plain' ? ['look' as const] : ['look' as const, 'plain' as const]) {
            if (Date.now() < until) await play(deal, seat, bot).catch((e: Error) => console.log(`deal ${deal}: problem: ${e.message.slice(0, 200)}`));
        }
        console.log(`worker ${args.worker}: deal ${deal} done`);
    }
    process.exit(0);
}

await Promise.all(Array.from({ length: Number(args.workers) }, (_, i) => new Promise<void>((done) => {
    const c = spawn(process.execPath, [...process.execArgv, process.argv[1]!, ...process.argv.slice(2), '--worker', String(i)], { stdio: ['ignore', 'inherit', 'inherit'] });
    const kill = setTimeout(() => c.kill('SIGKILL'), until - Date.now() + 90_000);
    c.on('close', () => { clearTimeout(kill); done(); });
})));
const rows: Row[] = (existsSync(out) ? readFileSync(out, 'utf-8') : '').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
/** Per deal (both ways round), so the deal's own luck evens out. */
const perDeal = (bot: string) => {
    const m = new Map<number, number[]>();
    for (const r of rows) if (r.bot === bot) m.set(r.deal, [...(m.get(r.deal) ?? []), r.score]);
    return new Map([...m].filter(([, s]) => s.length === 2).map(([d, s]) => [d, (s[0]! + s[1]!) / 2]));
};
const say = (x: number[]) => { const m = x.reduce((a, b) => a + b, 0) / x.length; return `${(100 * m).toFixed(1)}% ± ${(100 * Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, x.length - 1) / x.length)).toFixed(1)}`; };
const look = perDeal('look'), base = perDeal('plain'), both = [...look.keys()].filter((d) => base.has(d));
console.log(`\nlook-ahead against ${args.rival}: ${say([...look.values()])} over ${look.size} deals`);
if (base.size) console.log(`without it: ${say([...base.values()])} over ${base.size} deals\ndifference on the same ${both.length} deals: ${say(both.map((d) => look.get(d)! - base.get(d)!))}`);
const l = rows.filter((r) => r.bot === 'look'), times = l.flatMap((r) => r.times).sort((a, b) => a - b), at = (p: number) => times[Math.floor(p * (times.length - 1))];
const sum = (f: (r: Row) => number) => l.reduce((a, r) => a + f(r), 0);
console.log(`thinking: median ${at(0.5)} ms, 90% under ${at(0.9)}, longest ${at(1)}; ${sum((r) => r.searched)} decisions looked at (${(sum((r) => r.searched) / l.length).toFixed(0)} a duel), ${sum((r) => r.changed)} changed, ${sum((r) => r.late)} cut short`);
