// Wins the bot missed in played duels: at each of its own decisions, could it have won that turn (duel/src/net/win-search.ts)?
//   ENGINE_DATA=... npx tsx scripts/bot-lab/missed-wins.ts <duels.json> [--nodes 400] [--budget 1500] [--only 15]
// The file: [{ setup, answers, winner }] as the duels are stored.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { OcgResponse } from 'ocgcore-wasm';
import { decodeAnswer } from '@ygo/duel/answers';
import { setNetCardRows } from '@ygo/duel/net/data';
import { EventLog } from '@ygo/duel/net/events';
import { newMemory } from '@ygo/duel/net/obs';
import { WIN_SEARCH, WinSearch } from '@ygo/duel/net/win-search';
import { DuelSession, type Team } from '@ygo/duel/session';
import { findDataDir, loadEngine } from '../../src/duel/engine';

const { values: args, positionals } = parseArgs({ allowPositionals: true, options: { nodes: { type: 'string', default: '400' }, budget: { type: 'string', default: '1500' }, only: { type: 'string' } } });
const engine = await loadEngine();
setNetCardRows(JSON.parse(readFileSync(path.join(findDataDir(), 'cards.json'), 'utf-8')));
const docs = JSON.parse(readFileSync(positionals[0]!, 'utf-8')) as { setup: DuelSession['setup']; answers: string[]; winner: Team | null }[];
let turns = 0, wins = 0;
const times: number[] = [];
for (const [n, doc] of docs.entries()) {
    if (args.only && n + 1 !== Number(args.only)) continue;
    const bot = doc.setup.bots.indexOf(true) as Team, answers = doc.answers.map(decodeAnswer) as OcgResponse[], search = new WinSearch({ ...WIN_SEARCH, nodes: Number(args.nodes), budget: Number(args.budget) }, undefined, 7);
    const duel = new DuelSession(engine, { ...doc.setup, solo: false } as never, { pauseForBot: true, unwatched: true, answerer: (_m: unknown, d: DuelSession) => answers[d.answers.length]! } as never);
    const s = duel as unknown as { result: unknown; retry: boolean; turn: number; respond(r: OcgResponse): void };
    EventLog.attach(duel);
    duel.start();
    let told = -1, err = '';
    try {
        for (let guard = 0; guard < 20_000 && !s.result; guard++) {
            const q = duel.botQuestion;
            if (!answers[duel.answers.length]) throw new Error('out of answers');
            if (!q) {
                s.respond(answers[duel.answers.length]!);
                if (s.retry) throw new Error('an answer was refused');
                continue;
            }
            if (q.team === bot && told !== s.turn) {
                const t0 = performance.now(), before = search.stats.searched, line = await search.find(duel, bot, q.m, newMemory());
                if (search.stats.searched > before) times.push(performance.now() - t0);
                if (line && line.odds >= 0.5) {
                    told = s.turn;
                    wins++;
                    const v = duel.view(bot), name = (k: string) => k.replace(/:(\d+):.*/, (_x, c) => (Number(c) ? ` ${engine.name(Number(c))}` : ''));
                    console.log(`duel ${n + 1} turn ${s.turn} (${v.me.lp} v ${v.opp.lp}, bot ${doc.winner === bot ? 'won' : 'lost'}): wins ${Math.round(line.odds * 100)}% of guesses, ${line.nodes} tries, ${Math.round(performance.now() - t0)} ms: ${line.steps.map((x) => x.map(name).join('+')).join(' > ')}`);
                }
            }
            duel.botThink();
        }
    } catch (e) {
        err = (e as Error).message;
    }
    turns += s.turn;
    console.log(`duel ${n + 1}: ${s.turn} turns, ${duel.answers.length}/${answers.length} answers ${err}; ${search.stats.searched} of ${search.stats.asked} questions searched, ${(search.stats.ms / Math.max(1, search.stats.nodes)).toFixed(1)} ms a try, ${search.stats.late} cut short`);
    duel.destroy();
}
times.sort((a, b) => a - b);
console.log(`${wins} turns with a win at hand; ${times.length} searches: median ${times[times.length >> 1]?.toFixed(0)} ms, 90% under ${times[Math.floor(times.length * 0.9)]?.toFixed(0)} ms`);
process.exit(0);
