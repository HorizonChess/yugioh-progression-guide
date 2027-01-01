import type { FastifyInstance } from 'fastify';
import { ObjectId } from 'mongodb';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PITY_PRIZE, WHEEL_PRIZES, collectionKey, ownedCountsById, type PrizeId, type RewardEntry } from '@ygo/shared';
import { cardSetsCollection, cardsCollection } from '../src/cards/sync';
import { engineDataAvailable } from '../src/duel/engine';
import { duelsCollection } from '../src/duel/hub';
import { packSessions } from '../src/game/packs';
import { seriesCollection, seriesPlayersCollection } from '../src/game/series';
import { startMongo, testApp } from './helpers';

let mongo: MongoMemoryReplSet;
let app: FastifyInstance;

const TIMELINE = ['Legend of Blue Eyes White Dragon', 'Metal Raiders', 'Spell Ruler'];
const CARDS: [number, string, string][] = [
    [89631139, 'Blue-Eyes White Dragon', 'Normal Monster'], [46986414, 'Dark Magician', 'Normal Monster'], [74677422, 'Red-Eyes B. Dragon', 'Normal Monster'],
    [6368038, 'Gaia The Fierce Knight', 'Normal Monster'], [91152256, 'Celtic Guardian', 'Normal Monster'], [76184692, 'Hitotsu-Me Giant', 'Normal Monster'],
    [90357090, 'Silver Fang', 'Normal Monster'], [15025844, 'Mystical Elf', 'Normal Monster'], [54652250, 'Man-Eater Bug', 'Flip Effect Monster'],
    [66788016, 'Fissure', 'Spell Card'], [83764718, 'Monster Reborn', 'Spell Card'], [53129443, 'Dark Hole', 'Spell Card'],
    [59197169, 'Yami', 'Spell Card'], [4206964, 'Trap Hole', 'Trap Card'], [17814387, 'Reinforcements', 'Trap Card'], [50045299, 'Dragon Capture Jar', 'Trap Card'],
    [26202165, 'Sangan', 'Effect Monster'], [5318639, 'Mystical Space Typhoon', 'Spell Card'],
];
const MY_DECK = CARDS.flatMap(([id]) => [id, id, id]).slice(0, 40);

beforeAll(async () => void (mongo = await startMongo()));
afterAll(async () => void (await mongo.stop()));
beforeEach(async () => {
    ({ app } = await testApp(mongo));
    await cardSetsCollection(app.db).insertMany(TIMELINE.map((set_name, i) => ({ _id: set_name, set_name, set_code: `S${i}`, num_of_cards: 100, tcg_date: `2002-0${i + 3}-08` })));
    await cardsCollection(app.db).insertMany(CARDS.map(([id, name, type]) => ({
        _id: id, id, name, type, frameType: type.startsWith('Spell') ? 'spell' : type.startsWith('Trap') ? 'trap' : 'normal', desc: '', race: 'Warrior',
        card_sets: TIMELINE.map((set_name, i) => ({ set_name, set_code: `S${i}-EN001`, set_rarity: 'Common', set_rarity_code: '', set_price: '0' })), card_images: [],
    })) as never);
});
afterEach(async () => void (await app.close()));

/** A player in a solo run against a duelist. */
async function run(duelist = 'joey', shadow?: boolean) {
    const res = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: 'yugi@example.com', password: 'heart of the cards', duelistName: 'Yugi' } });
    const cookie = `sid=${res.cookies.find((c) => c.name === 'sid')!.value}`;
    const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    const made = await call('POST', '/api/series', { name: 'Against a bot', mode: 'solo', startSetIndex: 0, packsPerSet: 10, rival: duelist, ...(shadow ? { shadow } : {}) });
    expect(made.statusCode).toBe(201);
    const series = made.json<{ series: { id: string; rival: { id: string; duelist: string; shadow?: boolean } } }>().series;
    const seriesId = new ObjectId(series.id), rivalId = new ObjectId(series.rival.id);
    const me = (await seriesCollection(app.db).findOne({ _id: seriesId }))!.ownerId;
    /** Opens and saves the set's packs, and lets the rival do the same. */
    const open = async () => {
        const opened = await call('POST', `/api/series/${series.id}/packs/open`, {});
        expect(opened.statusCode).toBe(201);
        const session = await packSessions(app.db).findOne({ seriesId, userId: me, source: 'set', stage: 'opening' });
        expect((await call('POST', `/api/series/${series.id}/packs/${session!._id.toHexString()}/save`)).statusCode).toBe(204);
        await app.settleBackground();
    };
    const arm = async () => {
        await seriesPlayersCollection(app.db).updateOne({ seriesId, userId: me }, { $set: { collection: Object.fromEntries(CARDS.map(([id]) => [collectionKey(id, 'S0-EN001', 'Common'), 3])) } });
        expect((await call('PUT', `/api/series/${series.id}/decks/main`, { name: 'Main', mainDeck: MY_DECK, extraDeck: [], sideDeck: [] })).statusCode).toBe(200);
    };
    const rival = async () => (await seriesPlayersCollection(app.db).findOne({ seriesId, userId: rivalId }))!;
    const mine = async () => (await seriesPlayersCollection(app.db).findOne({ seriesId, userId: me }))!;
    const now = async () => (await seriesCollection(app.db).findOne({ _id: seriesId }))!;
    return { call, id: series.id, seriesId, rivalId, me, open, arm, rival, mine, now, series };
}
const reward = (prizeId: PrizeId): RewardEntry => ({ id: new ObjectId().toHexString(), prizeId, wonFromPackName: TIMELINE[0]!, wonFromSetIndex: 0, wonDate: new Date().toISOString(), status: 'available' });

describe.skipIf(!engineDataAvailable())('a solo run against a bot rival', () => {
    it('only a solo run has one, and it is one of the four rivals', async () => {
        const { call, series } = await run();
        expect(series.rival.duelist).toBe('joey');
        expect((await call('POST', '/api/series', { name: 'X', mode: 'duo', startSetIndex: 0, packsPerSet: 10, rival: 'joey' })).statusCode).toBe(400);
        expect((await call('POST', '/api/series', { name: 'X', mode: 'solo', startSetIndex: 0, packsPerSet: 10, rival: 'nobody' })).statusCode).toBe(400);
        // A duelist of the arena, but no rival.
        expect((await call('POST', '/api/series', { name: 'X', mode: 'solo', startSetIndex: 0, packsPerSet: 10, rival: 'yami_marik' })).statusCode).toBe(400);
    });

    it('opens as many packs as the player once, and builds legal decks from them', async () => {
        const { open, rival, seriesId, rivalId, call, id } = await run();
        await open();
        const r = await rival(), owned = ownedCountsById(r.collection);
        expect([...owned.values()].reduce((a, b) => a + b, 0)).toBe(10 * 9);
        for (const d of r.mind!.decks) {
            expect(d.main).toHaveLength(40);
            const n = new Map<number, number>();
            for (const c of [...d.main, ...d.extra, ...d.side]) n.set(c, (n.get(c) ?? 0) + 1);
            for (const [c, k] of n) expect(k).toBeLessThanOrEqual(Math.min(3, owned.get(c) ?? 0));
        }
        await app.rivals.ready(seriesId);
        expect(await packSessions(app.db).countDocuments({ seriesId, userId: rivalId })).toBe(1);
        // The player isn't told its cards.
        const seen = (await call('GET', `/api/series/${id}`)).body;
        expect(seen).not.toContain('"mind"');
    });

    it("books the match by itself: the run moves on, both get their prize, and the rival spends its own", async () => {
        const { open, arm, call, id, rival, mine, now, seriesId } = await run();
        await open();
        await arm();
        // Typed in, it isn't taken: the match is played.
        expect((await call('POST', `/api/series/${id}/matches`, { result: 'win' })).statusCode).toBe(409);
        const started = await call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'run', games: 1 });
        expect(started.statusCode).toBe(201);
        const { duel } = started.json<{ duel: { id: string; run?: boolean; players: { duelist?: string }[] } }>();
        expect(duel.run).toBe(true);
        expect(duel.players.some((p) => p.duelist === 'joey')).toBe(true);
        // One at a time.
        expect((await call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'run' })).statusCode).toBe(409);
        expect((await call('POST', `/api/duels/${duel.id}/concede`)).statusCode).toBe(204);
        await app.settleBackground();
        const s = await now();
        expect(s.currentSetIndex).toBe(1);
        expect(s.matchHistory).toHaveLength(1);
        expect((await mine()).rewards.map((r) => r.prizeId)).toEqual(['pity-packs']);
        const r = await rival();
        // Its wheel is spun, and what it won claimed (or kept for later: a ticket, an unban).
        expect(r.rewards).toHaveLength(1);
        expect(r.rewards[0]!.prizeId).not.toBe('spin');
        expect(r.mind!.decks.reduce((n, d) => n + d.won, 0)).toBe(1);
        // It counts on the run, not in the practice record.
        expect((await call('GET', '/api/duels/practice/record')).json<{ record: object }>().record).toEqual({});
        expect(await duelsCollection(app.db).countDocuments({ seriesId, 'match.over': true })).toBe(1);
    });

    it('claims each kind of prize, and keeps what is better kept', async () => {
        const { open, arm, rival, now, mine, seriesId, rivalId } = await run();
        await open();
        await arm();
        const all = [...WHEEL_PRIZES.map((p) => p.id), PITY_PRIZE.id];
        await seriesPlayersCollection(app.db).updateOne({ seriesId, userId: rivalId }, { $set: { rewards: all.map(reward) } });
        await app.rivals.ready(seriesId);
        const left = (await rival()).rewards.filter((r) => r.status === 'available').map((r) => r.prizeId);
        // (These cards are all Common, and there are no tournament packs in this catalog: nothing to take with those.)
        for (const prize of ['wildcard-common', 'wildcard-starlight', 'ban', 'snatch-steal', 'pity-packs']) expect(left).not.toContain(prize);
        // Kept for a set that opens badly.
        expect(left).toContain('redoer-ticket');
        expect((await mine()).collection).toBeTruthy();
        // Never a deck with a banned card in it.
        const s = await now(), r = await rival();
        for (const d of r.mind!.decks) expect(d.main.some((c) => s.bannedCardIds.includes(c))).toBe(false);
    });

    it('a shadow match is only against a rival, and its cheats stay out of what the player is sent', async () => {
        const { call, series, id, open, arm, seriesId } = await run('pegasus', true);
        expect(series.rival.shadow).toBe(true);
        expect((await call('POST', '/api/series', { name: 'X', mode: 'solo', startSetIndex: 0, packsPerSet: 10, shadow: true })).statusCode).toBe(400);
        await open();
        await arm();
        expect((await call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'run', games: 1 })).statusCode).toBe(201);
        const duel = (await duelsCollection(app.db).findOne({ seriesId }))!;
        expect(duel.players.find((p) => p.bot)).toMatchObject({ shadow: 'eye', level: 'hard' });
        expect((await call('GET', `/api/series/${id}`)).body).not.toMatch(/shopped|"eye"/);
    });

    it.each([true, false])('Kaiba buys three cards after a match, once, in a shadow run only (%s)', async (shadow) => {
        const { open, arm, call, id, rival, seriesId, rivalId } = await run('kaiba', shadow);
        await open();
        await arm();
        const { duel } = (await call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'run', games: 1 })).json<{ duel: { id: string } }>();
        expect((await call('POST', `/api/duels/${duel.id}/concede`)).statusCode).toBe(204);
        await app.settleBackground();
        /** His cards, less what came out of packs and wildcards: what he bought. */
        const bought = async () => {
            const r = await rival(), sum = (c: Record<string, number>) => Object.values(c).reduce((x, y) => x + y, 0);
            const packs = (await packSessions(app.db).find({ seriesId, userId: rivalId, stage: 'saved' }).toArray()).reduce((n, x) => n + x.packs.flat().length, 0);
            return { cards: sum(r.collection) - packs - r.rewards.filter((x) => x.status === 'claimed' && x.prizeId.startsWith('wildcard')).length, shopped: r.shopped };
        };
        const once = { cards: shadow ? 3 : 0, shopped: shadow ? 1 : undefined };
        expect(await bought()).toEqual(once);
        // Woken again (the server restarted, say), he buys nothing more for the same match.
        await app.rivals.ready(seriesId);
        expect(await bought()).toEqual(once);
    });

    it('goes with the run when it is deleted', async () => {
        const { call, id, seriesId, open } = await run();
        await open();
        expect((await call('DELETE', `/api/series/${id}`)).statusCode).toBe(204);
        expect(await seriesPlayersCollection(app.db).countDocuments({ seriesId })).toBe(0);
        expect(await packSessions(app.db).countDocuments({ seriesId })).toBe(0);
    });
});
