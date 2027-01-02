// Goes through a stored duel (a record as replay-duel.ts takes it: { setup, answers }) as the bot saw it: at each of its decisions the board,
// what it did, and how its net alone rates that and the other moves. For finding out why it played something silly.
//   npx tsx scripts/review-duel.ts path/to/duel.json [from turn] [to turn]
import { readFileSync } from 'node:fs';
import type { DuelCardView, DuelView } from '@ygo/shared';
import { applyChoice, newMemory, observe, type Pending } from '@ygo/duel/net/obs';
import { commonSense } from '@ygo/duel/net/sense';
import { EventLog } from '@ygo/duel/net/events';
import { DuelSession, type DuelSetup } from '@ygo/duel/session';
import { loadEngine } from '../src/duel/engine';
import { decode } from '../src/duel/hub';
import { netPolicy } from './deck-lab/net-pilot';

const [file, from = '1', to = '999'] = process.argv.slice(2);
if (!file) throw new Error('Usage: tsx scripts/review-duel.ts <record.json> [from turn] [to turn]');
const record = JSON.parse(readFileSync(file, 'utf-8')) as { setup: DuelSetup; answers: string[] }, answers = record.answers.map(decode);
const engine = await loadEngine(), { policy, table } = await netPolicy();
const name = (c: number) => (c ? engine.name(c) : '?'), plain = (v: unknown) => JSON.stringify(v, (_k, x: unknown) => (typeof x === 'bigint' ? `${x}n` : x));
const card = (c: DuelCardView | null) => c && `${name(c.code)}${c.atk === undefined ? '' : ` ${c.defense ? `DEF ${c.def}` : `ATK ${c.atk}`}`}${c.faceUp ? '' : ' (face-down)'}`;
const side = (s: DuelView['me']) => `${s.lp} LP | ${s.monsters.map(card).filter(Boolean).join(', ') || 'no monsters'} | ${[...s.spells, s.field].map(card).filter(Boolean).join(', ') || 'no Spells or Traps'}`;
/** The card an answer is about: it names it by its place in one of the question's lists. */
const LISTS = ['summons', 'special_summons', 'pos_changes', 'monster_sets', 'spell_sets', 'activates'];
function about(m: Record<string, unknown>, r: Record<string, unknown>): string {
    const pick = (list: unknown, i: unknown) => name((list as { code?: number }[] | undefined)?.[i as number]?.code ?? 0);
    if (Array.isArray(r.indicies)) return r.indicies.map((i) => pick(m.selects, i)).join(' + ');
    if (typeof r.index !== 'number') return '';
    if (typeof r.action !== 'number') return m.selects ? pick(m.selects, r.index) : '';
    return pick(m.attacks ? (r.action === 1 ? m.attacks : m.chains) : m[LISTS[r.action]!], r.index);
}
console.log(`${answers.length} answers; level ${record.setup.botLevel ?? 'normal'}; bots ${plain(record.setup.bots)}`);
let board = '', mem = newMemory();
for (let n = 0; n < answers.length; n++) {
    const duel = new DuelSession(engine, record.setup, { pauseForBot: true });
    try {
        EventLog.attach(duel);
        duel.start(answers.slice(0, n));
        const q = duel.botQuestion;
        if (!q) continue;
        const view = duel.view(q.team);
        if (view.turn < Number(from) || view.turn > Number(to)) continue;
        const now = `\n== Turn ${view.turn} (${view.turnPlayer === 'me' ? "the bot's" : "the player's"})\n   bot:    ${side(view.me)} | hand: ${view.me.hand.map((c) => name(c.code)).join(', ')}\n   player: ${side(view.opp)} | hand: ${view.opp.hand.length}`;
        if (now !== board) console.log((board = now));
        // (A choice made in steps, card by card, is rated at its first step.)
        const pending: Pending | null = null, seen = observe(duel, q.team, q.m, pending, mem, table);
        if (seen.options.length < 2) continue;
        const [ev] = await policy.evaluate([seen.obs]), top = Math.max(...ev!.logits), odds = ev!.logits.map((l) => Math.exp(l - top)), all = odds.reduce((a, b) => a + b, 0);
        const did = plain(answers[n]), sense = commonSense(ev!.logits, seen.options, q.m, duel, q.team, mem);
        const moves = seen.options.map((o, i) => { const r = applyChoice(q.m, seen, i, pending, newMemory()), at = o as unknown as { kind: string; code?: number }; return { text: `${at.kind} ${at.code ? name(at.code) : 'answer' in r ? about(q.m as never, r.answer as never) : ''}`.trim(), p: odds[i]! / all, no: sense[i]! < ev!.logits[i]!, played: 'answer' in r && plain(r.answer) === did }; }).sort((a, b) => b.p - a.p);
        // (Who it declared an attack with counts when it picks the target.)
        const played = seen.options.findIndex((_, i) => { const r = applyChoice(q.m, seen, i, pending, newMemory()); return 'answer' in r && plain(r.answer) === did; });
        if (played >= 0) { const next = { ...mem }; applyChoice(q.m, seen, played, pending, next); mem = next; }
        // (What the engine answers by itself on the way to the next real question.)
        if (!moves.some((x) => x.played) && /"index":null|"places"/.test(did)) continue;
        console.log(`   #${n} expects ${(50 + 50 * ev!.value).toFixed(0)}%: ${moves.filter((x, i) => i < 5 || x.played).map((x) => `${x.played ? '>>' : ''}${x.text} ${(100 * x.p).toFixed(0)}%${x.no ? ' (senseless)' : ''}`).join(' | ')}${moves.some((x) => x.played) ? '' : ` | played ${did}`}`);
    } catch (e) {
        console.log(`   #${n} ${String(e).slice(0, 160)}`);
    } finally {
        duel.destroy();
    }
}
process.exit(0);
