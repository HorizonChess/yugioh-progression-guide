// Deck lab: where the net would make a move its common sense (duel/src/net/sense.ts) finds pointless, what the look-ahead decides: it may
// still make it, if it proves better. Duels between decks the bot built, and the positions of stored duels.
//   npx tsx scripts/deck-lab/sense-proof.ts <seed> <seconds> <sets, as 8,16> [duels at once=8] [folder of stored duels]
import { readdirSync, readFileSync } from 'node:fs';
import { OcgMessageType as M, type OcgMessage, type OcgResponse } from 'ocgcore-wasm';
import { botAnswer } from '@ygo/duel/bot';
import { buildFrom, poolOf, whenOf } from '@ygo/duel/deck/builder';
import { WEIGHTS } from '@ygo/duel/deck/weights';
import { EventLog } from '@ygo/duel/net/events';
import { LOOK_AHEAD, LookAhead } from '@ygo/duel/net/look-ahead';
import { NetBot } from '@ygo/duel/net/netbot';
import { applyChoice, newMemory, observe } from '@ygo/duel/net/obs';
import { commonSense } from '@ygo/duel/net/sense';
import { DUEL_RULES, DuelSession, type DuelSetup, type Team } from '@ygo/duel/session';
import { loadEngine } from '../../src/duel/engine';
import { decode } from '../../src/duel/hub';
import { netPolicy } from './net-pilot';
import { TIMELINE, cardById, openRun, seededRng } from './pool';

const [seed = '1', seconds = '50', sets = '8,16', atOnce = '8', stored] = process.argv.slice(2), rng = seededRng(Number(seed)), list = sets.split(',').map(Number);
const engine = await loadEngine(), { policy, table } = await netPolicy(), net = new NetBot(policy, table, 0), look = new LookAhead(net, policy, table, { ...LOOK_AHEAD, budget: 20_000 }, undefined, 1);
engine.simCore();
while (!engine.simCore()) await new Promise((r) => setTimeout(r, 20));
const same = (a: unknown, b: unknown) => JSON.stringify(a, (_k, x: unknown) => (typeof x === 'bigint' ? `${x}n` : x)) === JSON.stringify(b, (_k, x: unknown) => (typeof x === 'bigint' ? `${x}n` : x));
const count = { asked: 0, still: 0 }, show = (c: { code: number; atk?: number; def?: number; defense?: boolean; faceUp: boolean } | null) => c && `${c.code ? engine.name(c.code) : '?'} ${c.defense ? `DEF ${c.def ?? '?'}` : c.atk}`;
/** The look-ahead's answer where the net's favourite is a move that looks pointless; null anywhere else. */
async function judge(m: OcgMessage, duel: DuelSession, team: Team): Promise<OcgResponse | null> {
    if (m.type !== M.SELECT_BATTLECMD && m.type !== M.SELECT_CHAIN && m.type !== M.SELECT_IDLECMD) return null;
    const mem = net.memoryOf(duel)[team], seen = observe(duel, team, m, null, mem, table);
    if (seen.options.length < 2) return null;
    const raw = (await policy.evaluate([seen.obs]))[0]!.logits, top = raw.indexOf(Math.max(...raw)), now = commonSense(raw, seen.options, m, duel, team, mem);
    if (now[top]! >= raw[top]!) return null;
    const first = applyChoice(m, seen, top, null, newMemory()), view = duel.view(team);
    const does = await look.answer(m, duel, team), still = 'answer' in first && same(first.answer, does), o = seen.options[top] as unknown as { kind: string; ptr: { code?: number; sequence: number } | null };
    count.asked++;
    if (still) count.still++;
    console.log(`${still ? 'STILL DOES' : 'leaves it '} turn ${view.turn} ${o.kind} ${show(view.me.monsters[o.ptr?.sequence ?? -1] ?? null) ?? ''}: ${view.me.monsters.map(show).filter(Boolean).join(', ')} | ${view.opp.monsters.map(show).filter(Boolean).join(', ')} | LP ${view.me.lp}-${view.opp.lp} | hand ${view.me.hand.map((c) => engine.name(c.code)).join(', ') || '-'} | set ${view.me.spells.filter((c) => c?.code).map((c) => engine.name(c!.code)).join(', ') || '-'}`);
    return does;
}
if (stored) for (const f of readdirSync(stored).filter((x) => x >= '2027-01-02')) {
    const rec = JSON.parse(readFileSync(`${stored}/${f}`, 'utf-8')) as { setup: DuelSetup; answers: string[] }, answers = rec.answers.map(decode), at: number[] = [];
    // (Once through to find the bot's battles and Earthshakers, then to each.)
    const scout = new DuelSession(engine, rec.setup), s = scout as unknown as { feed(r: OcgResponse): void; lastAsked: OcgMessage & { player: Team }; answers: unknown[] }, feed = s.feed.bind(scout);
    let n = 0;
    s.feed = (r) => { const a = r as unknown as { action?: number; index?: number | null }, q = s.lastAsked as unknown as { type: number; player: Team; selects?: { code: number }[] }; if (q && rec.setup.bots[q.player] && ((q.type === M.SELECT_BATTLECMD && a.action === 1) || (q.type === M.SELECT_CHAIN && q.selects?.[a.index ?? -1]?.code === 60866277))) at.push(n); n++; feed(r); };
    scout.start(answers);
    scout.destroy();
    for (const k of at) {
        const duel = new DuelSession(engine, rec.setup, { pauseForBot: true });
        EventLog.attach(duel);
        try { duel.start(answers.slice(0, k)); const q = duel.botQuestion; if (q) await judge(q.m, duel, q.team); } catch (e) { console.log(String(e).slice(0, 120)); }
        duel.destroy();
    }
} else {
    const end = performance.now() + Number(seconds) * 1000;
    let turn = 0;
    await Promise.all(Array.from({ length: Number(atOnce) }, async () => {
        while (performance.now() < end) {
            const set = list[turn++ % list.length]!, runs = [0, 1].map(() => openRun(0, set - 1, 15, rng)), decks = runs.map((run) => {
                for (const id of run.owned.keys()) engine.learn(id, cardById.get(id)!.name);
                const p = poolOf(engine, run.owned, new Set(), whenOf(TIMELINE[set - 1]!.tcg_date)), d = buildFrom(p, { weights: WEIGHTS, rng })!, canon = new Map(p.cards.concat(p.extras.map((e) => e.p)).map((x) => [x.code, x.canon]));
                return { main: d.main.map((c) => canon.get(c)!), extra: d.extra.map((c) => canon.get(c)!) };
            });
            let next: OcgResponse | null = null;
            const duel = new DuelSession(engine, { seed: [1, 2, 3, 4].map(() => String(1 + Math.floor(rng() * 2 ** 48))), mode: runs[0]!.mode, decks, names: ['A', 'B'], bots: [true, true], botLevel: 'plain', rules: DUEL_RULES } as never, { pauseForBot: true, unwatched: true, answerer: (m, d, t) => { const a = next; next = null; return a ?? botAnswer(m, d, t); } });
            EventLog.attach(duel);
            duel.start();
            for (let n = 0; n < 4000 && duel.botToThink && performance.now() < end; n++) {
                const q = duel.botQuestion!;
                next = (await judge(q.m, duel, q.team)) ?? (await net.answer(q.m, duel, q.team));
                duel.botThink();
            }
            duel.destroy();
        }
    }));
}
console.log(count);
process.exit(0);
