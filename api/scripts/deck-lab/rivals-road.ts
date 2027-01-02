// Deck lab: the four shadow rivals and a fair bot along the same road, each opening their own packs by the game's rules and cheating in
// their own way off the board (api/src/game/rival.ts): Kaiba buys three cards a match, Joey opens the better of two boxes and takes the
// better of two spins. A match a set, won or lost by a coin: a loss gives three packs more, a win a spin. Bans, tickets and tournament
// packs are left out. Writes the deck each would play at these sets, for ygo-selfplay's rivals-robin.ts.
//   npx tsx scripts/deck-lab/rivals-road.ts <out.json> <first road> <roads> [sets=3,7,12,20]
import { writeFileSync } from 'node:fs';
import { ruleEraFor, starlightGrant, wheelPrizesFor, wildcardCeiling, wildcardGrant, type PrizeId } from '@ygo/shared';
import { whenOf } from '@ygo/duel/deck/builder';
import { chooseDeck, haul, newMind, pickCard, rethink, type Mind } from '@ygo/duel/deck/mind';
import { WEIGHTS } from '@ygo/duel/deck/weights';
import { loadEngine } from '../../src/duel/engine';
import { TIMELINE, cardById, openRun, seededRng } from './pool';

const WHO = ['fair', 'yami_yugi', 'kaiba', 'pegasus', 'joey'] as const, BEST = ['wildcard-starlight', 'snatch-steal', 'wildcard-ultimate-secret', 'wildcard-ultra', 'wildcard-super'];
const [out, first, roads, at = '3,7,12,20'] = process.argv.slice(2), sets = at.split(',').map(Number), engine = await loadEngine(), prizes = wheelPrizesFor('duo');
const dates = new Map(TIMELINE.map((s) => [s.set_name, s.tcg_date])), cards = [...cardById.values()], rows: unknown[] = [];
for (const c of cards) engine.learn(c.id, c.name);
const place = (id: string) => BEST.indexOf(id) + 1 || 9, pour = (into: Map<number, number>, from: Map<number, number>) => from.forEach((n, id) => into.set(id, (into.get(id) ?? 0) + n));
const codes = (m: Map<number, number>) => [...m].flatMap(([id, n]) => Array<number>(n).fill(id));
for (let road = Number(first); road < Number(first) + Number(roads); road++) {
    const all = WHO.map((who, i) => ({ who, rng: seededRng(road * 101 + i * 7919 + 5), owned: new Map<number, number>(), mind: newMind() as Mind }));
    for (let s = 0; s < Math.max(...sets); s++) {
        const set = TIMELINE[s]!, when = whenOf(set.tcg_date);
        for (const p of all) {
            const { rng, owned } = p, luck = p.who === 'joey', thinking = { weights: WEIGHTS, rng, when, ...(luck ? { lucky: true } : {}) };
            let box = openRun(s, s, 24, rng).owned;
            if (luck) { const two = openRun(s, s, 24, rng).owned; if (haul(engine, codes(two), thinking) > haul(engine, codes(box), thinking)) box = two; }
            pour(owned, box);
            p.mind = await rethink(engine, p.mind, owned, new Set(), thinking);
            if (sets.includes(s + 1)) { const d = chooseDeck(p.mind)!; rows.push({ road, set: s + 1, who: p.who, mode: ruleEraFor(set.tcg_date).id, plan: d.plan ?? 'mixed', score: d.score, main: d.main, extra: d.extra }); }
            // The match is over.
            const take = async (ids: number[]) => { const id = ids.length ? await pickCard(engine, p.mind, owned, new Set(), ids, thinking) : null; if (id !== null) owned.set(id, (owned.get(id) ?? 0) + 1); };
            const upTo = () => cards.filter((c) => starlightGrant(c, set.tcg_date, dates)).map((c) => c.id);
            if (rng() < 0.5) pour(owned, openRun(s, s, 3, rng).owned);
            else {
                const spin = () => prizes[Math.floor(rng() * prizes.length)]!.id as PrizeId;
                let prize = spin();
                if (luck) { const b = spin(); if (place(b) < place(prize)) prize = b; }
                if (prize === 'wildcard-starlight') await take(upTo());
                else if (prize === 'snatch-steal') await take([...all.find((x) => x !== p)!.owned.keys()]);
                else if (prize.startsWith('wildcard')) { const top = wildcardCeiling(cards, set, prize); await take(cards.filter((c) => wildcardGrant(c, set, top)).map((c) => c.id)); }
            }
            if (p.who === 'kaiba') for (let i = 0; i < 3; i++) await take(upTo());
        }
        console.log(`road ${road} set ${s + 1}`);
    }
    writeFileSync(out!, JSON.stringify(rows));
}
process.exit(0);
