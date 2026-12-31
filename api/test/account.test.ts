import type { FastifyInstance } from 'fastify';
import { ObjectId } from 'mongodb';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { usersCollection } from '../src/auth/users';
import { cardSetsCollection } from '../src/cards/sync';
import { duelsCollection, type DuelDoc } from '../src/duel/hub';
import { FORMER_DUELIST } from '../src/game/account';
import { invitesCollection } from '../src/game/invites';
import { matchReports } from '../src/game/matches';
import { notificationsCollection } from '../src/game/notifications';
import { packSessions } from '../src/game/packs';
import { pushSubscriptions } from '../src/game/push';
import { seriesCollection, seriesPlayersCollection } from '../src/game/series';
import { avatarsCollection } from '../src/routes/profile';
import { startMongo, testApp } from './helpers';
import type { ExportReply, InviteCodeReply, MeReply, NewSeriesReply, SeriesListReply, SeriesReply, UserReply } from './replies';

let mongo: MongoMemoryReplSet;
let app: FastifyInstance;

const SET = 'Legend of Blue Eyes White Dragon';
const PASSWORD = 'heart of the cards';

beforeAll(async () => {
    mongo = await startMongo();
});
afterAll(async () => {
    await mongo.stop();
});
beforeEach(async () => {
    ({ app } = await testApp(mongo));
    await cardSetsCollection(app.db).insertOne({ _id: SET, set_name: SET, set_code: 'LOB', num_of_cards: 100, tcg_date: '2002-03-08' } as never);
});
afterEach(async () => {
    await app.close();
});

async function player(name: string) {
    const res = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: `${name.toLowerCase()}@example.com`, password: PASSWORD, duelistName: name } });
    const cookie = `sid=${res.cookies.find((c) => c.name === 'sid')!.value}`;
    const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    return { name, id: new ObjectId(res.json<UserReply>().user.id), call };
}
type Player = Awaited<ReturnType<typeof player>>;

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const series = async (owner: Player, mode: 'solo' | 'duo', name: string) =>
    new ObjectId((await owner.call('POST', '/api/series', { name, mode, startSetIndex: 0, packsPerSet: 12 })).json<NewSeriesReply>().series.id);

/** A duo series both play in. */
async function duo(owner: Player, rival: Player): Promise<ObjectId> {
    const id = await series(owner, 'duo', 'Battle City');
    const { code } = (await owner.call('POST', `/api/series/${id.toHexString()}/invites`)).json<InviteCodeReply>();
    expect((await rival.call('POST', '/api/invites/accept', { code })).statusCode).toBe(201);
    return id;
}

/** A stored duel, as the hub would have left it (its moves don't matter here). */
async function duel(seriesId: ObjectId, input: Partial<DuelDoc> & Pick<DuelDoc, 'players' | 'kind' | 'status'>): Promise<ObjectId> {
    const now = new Date();
    const doc: DuelDoc = {
        _id: new ObjectId(), seriesId, setIndex: 0, setName: SET, challengerId: input.players[0]!.userId, mode: 'classic' as DuelDoc['mode'],
        setup: null, engineVersion: 'test', answers: ['{}'], winner: null, reason: null, createdAt: now, updatedAt: now, ...input,
    };
    await duelsCollection(app.db).insertOne(doc);
    return doc._id;
}
const human = (p: Player) => ({ userId: p.id, name: p.name, deckId: 'main', bot: false });
const bot = { userId: null, name: 'Practice Bot', deckId: null, bot: true };

describe('downloading your data', () => {
    it('needs a sign-in', async () => {
        expect((await app.inject({ method: 'GET', url: '/api/account/export' })).statusCode).toBe(401);
    });

    it('gives the account, its series and what is in them, and nothing secret', async () => {
        const yami = await player('Yami');
        const kaiba = await player('Kaiba');
        await yami.call('PUT', '/api/profile/avatar', { image: `data:image/png;base64,${PNG.toString('base64')}` });
        await yami.call('POST', '/api/push/subscriptions', { endpoint: 'https://fcm.googleapis.com/fcm/send/secret-device-address', keys: { p256dh: 'BPk3', auth: 'a1' } });
        const solo = await series(yami, 'solo', 'Alone');
        const shared = await duo(yami, kaiba);
        await seriesPlayersCollection(app.db).updateOne({ seriesId: solo, userId: yami.id }, { $set: { collection: { '89631139|LOB-001|Ultra Rare': 2 } } });
        await duel(shared, { players: [human(yami), human(kaiba)], kind: 'rival', status: 'finished', winner: 0, reason: 'Kaiba surrendered' });
        await app.settleBackground();

        const res = await yami.call('GET', '/api/account/export');
        expect(res.statusCode).toBe(200);
        expect(res.headers['content-disposition']).toContain('attachment');
        const data = res.json<ExportReply>();
        expect(data.account).toMatchObject({ id: yami.id.toHexString(), email: 'yami@example.com', duelistName: 'Yami', hasPassword: true, googleAccountId: null });
        expect(data.account.photo).toMatch(/^data:image\/png;base64,/);
        expect(data.signIns).toHaveLength(1);
        expect(data.series.map((s: { name: string }) => s.name).sort()).toEqual(['Alone', 'Battle City']);
        const alone = data.series.find((s: { name: string }) => s.name === 'Alone');
        expect(alone!.yours!.collection).toEqual({ '89631139|LOB-001|Ultra Rare': 2 });
        expect(alone!.youOwnIt).toBe(true);
        expect(data.series.find((s: { name: string }) => s.name === 'Battle City')!.otherMemberIds).toEqual([kaiba.id.toHexString()]);
        expect(data.invites).toHaveLength(1);
        expect(data.notifications.map((n: { type: string }) => n.type)).toContain('invite-accepted');
        expect(data.pushDevices).toEqual([expect.objectContaining({ pushService: 'fcm.googleapis.com' })]);
        expect(data.duels).toEqual([expect.objectContaining({ kind: 'rival', status: 'finished', result: 'won', against: { name: 'Kaiba', bot: false } })]);

        // No password hash, session or link token, push address or keys; nothing of the rival's but their id and name.
        const stored = await usersCollection(app.db).findOne({ _id: yami.id });
        const text = res.body;
        expect(text).not.toContain(stored!.passwordHash);
        expect(text).not.toContain('argon2');
        expect(text).not.toContain('secret-device-address');
        expect(text).not.toContain('BPk3');
        expect(text).not.toContain('kaiba@example.com');
        expect(text).not.toMatch(/"answers"|codeHash/);
    });
});

describe('deleting your account', () => {
    it('needs a sign-in and the right password', async () => {
        const yami = await player('Yami');
        expect((await app.inject({ method: 'POST', url: '/api/account/delete', payload: { password: PASSWORD } })).statusCode).toBe(401);
        expect((await yami.call('POST', '/api/account/delete', {})).statusCode).toBe(403);
        expect((await yami.call('POST', '/api/account/delete', { password: 'exodia' })).statusCode).toBe(403);
        // The duelist name is only proof for an account with no password.
        expect((await yami.call('POST', '/api/account/delete', { duelistName: 'Yami' })).statusCode).toBe(403);
        expect((await yami.call('POST', '/api/account/delete', { password: PASSWORD, extra: true })).statusCode).toBe(400);
        expect(await usersCollection(app.db).countDocuments({ _id: yami.id })).toBe(1);
        expect((await yami.call('GET', '/api/auth/me')).json<MeReply>().user!.duelistName).toBe('Yami');
    });

    it('takes the typed duelist name from an account that only signs in with Google', async () => {
        const yami = await player('Yami');
        await usersCollection(app.db).updateOne({ _id: yami.id }, { $unset: { passwordHash: '' }, $set: { googleSub: 'g-1' } });
        expect((await yami.call('POST', '/api/account/delete', { password: PASSWORD })).statusCode).toBe(403);
        expect((await yami.call('POST', '/api/account/delete', { duelistName: 'Kaiba' })).statusCode).toBe(403);
        expect((await yami.call('POST', '/api/account/delete', { duelistName: ' yami ' })).statusCode).toBe(204);
        expect(await usersCollection(app.db).countDocuments({})).toBe(0);
    });

    it('removes the account and everything of its own from every collection', async () => {
        const yami = await player('Yami');
        const kaiba = await player('Kaiba');
        await yami.call('PUT', '/api/profile/avatar', { image: `data:image/png;base64,${PNG.toString('base64')}` });
        await yami.call('POST', '/api/push/subscriptions', { endpoint: 'https://fcm.googleapis.com/fcm/send/phone', keys: { p256dh: 'BPk3', auth: 'a1' } });
        await yami.call('POST', '/api/auth/password/forgot', { email: 'yami@example.com' });
        const solo = await series(yami, 'solo', 'Alone');
        // A duo series still waiting for its rival, with an invite out to Kaiba (who is told of it).
        const waiting = await series(yami, 'duo', 'Waiting');
        expect((await yami.call('POST', `/api/series/${waiting.toHexString()}/invites`, { duelistName: 'Kaiba' })).statusCode).toBe(201);
        await packSessions(app.db).insertOne({ _id: new ObjectId(), seriesId: solo, userId: yami.id, setIndex: 0, setName: SET, source: 'set', packs: [], flipped: [], stage: 'saved', active: true, createdAt: new Date() });
        await duel(solo, { players: [human(yami), bot], kind: 'practice', status: 'finished', winner: 0 });
        await app.settleBackground();
        const yamis = { userId: yami.id };
        expect(await notificationsCollection(app.db).countDocuments({ userId: kaiba.id })).toBe(1);
        expect(await app.db.collection('authTokens').countDocuments(yamis)).toBeGreaterThan(0);

        const res = await yami.call('POST', '/api/account/delete', { password: PASSWORD });
        expect(res.statusCode).toBe(204);
        // The cookie is taken back, and the old one opens nothing.
        expect(res.cookies.find((c) => c.name === 'sid')!.value).toBe('');
        expect((await yami.call('GET', '/api/auth/me')).json<MeReply>().user).toBeNull();
        expect((await yami.call('GET', '/api/series')).statusCode).toBe(401);

        expect(await usersCollection(app.db).countDocuments({ _id: yami.id })).toBe(0);
        expect(await app.db.collection('sessions').countDocuments(yamis)).toBe(0);
        expect(await app.db.collection('authTokens').countDocuments(yamis)).toBe(0);
        expect(await avatarsCollection(app.db).countDocuments({ _id: yami.id })).toBe(0);
        expect((await app.inject({ method: 'GET', url: `/api/avatars/${yami.id.toHexString()}` })).statusCode).toBe(404);
        expect(await pushSubscriptions(app.db).countDocuments({})).toBe(0);
        expect(await seriesCollection(app.db).countDocuments({})).toBe(0);
        expect(await seriesPlayersCollection(app.db).countDocuments({})).toBe(0);
        expect(await packSessions(app.db).countDocuments({})).toBe(0);
        expect(await invitesCollection(app.db).countDocuments({})).toBe(0);
        // The finished practice duel is kept for the bots to learn from, tied to no one and no series.
        const keptDuels = await duelsCollection(app.db).find({}).toArray();
        expect(keptDuels).toHaveLength(1);
        expect(keptDuels[0]).toMatchObject({ seriesId: null, status: 'finished', challengerId: null });
        expect(keptDuels[0]!.players.some((p) => p.userId)).toBe(false);
        expect(JSON.stringify(keptDuels)).not.toContain(yami.id.toHexString());
        // Kaiba's invite to the series that's gone went with it.
        expect(await notificationsCollection(app.db).countDocuments({})).toBe(0);
        // Kaiba's own account is untouched, and the name and email are free again.
        expect((await kaiba.call('GET', '/api/auth/me')).json<MeReply>().user!.duelistName).toBe('Kaiba');
        expect((await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: 'yami@example.com', password: PASSWORD, duelistName: 'Yami' } })).statusCode).toBe(201);
    });

    it('leaves a shared series to the rival, without the one who left', async () => {
        const yami = await player('Yami');
        const kaiba = await player('Kaiba');
        const id = await duo(yami, kaiba);
        const at = new Date();
        await seriesCollection(app.db).updateOne({ _id: id }, { $set: { matchHistory: [{ setIndex: 0, setName: SET, winnerId: yami.id, loserId: kaiba.id, at }, { setIndex: 1, setName: 'Metal Raiders', winnerId: kaiba.id, loserId: yami.id, at }] } });
        await seriesPlayersCollection(app.db).updateOne({ seriesId: id, userId: kaiba.id }, { $set: { collection: { '89631139|LOB-001|Ultra Rare': 1 } } });
        await matchReports(app.db).insertOne({ _id: new ObjectId(), seriesId: id, setIndex: 0, setName: SET, reporterId: yami.id, winnerId: yami.id, loserId: kaiba.id, status: 'confirmed', createdAt: at });
        const played = await duel(id, { players: [human(yami), human(kaiba)], kind: 'rival', status: 'finished', winner: 1, reason: 'Yami surrendered', seats: [0, 1], setup: { names: ['Yami', 'Kaiba'] } as never });
        const open = await duel(id, { players: [human(kaiba), human(yami)], kind: 'rival', status: 'pregame', openKey: `${id.toHexString()}:rival`, challengerId: kaiba.id });
        const practice = await duel(id, { players: [human(yami), bot], kind: 'practice', status: 'finished', winner: 0 });
        const kaibasPractice = await duel(id, { players: [bot, human(kaiba)], kind: 'practice', status: 'finished', winner: 1 });
        await app.settleBackground();
        // Kaiba heard from Yami ("Yami joined…" went to Yami; put one from Yami in Kaiba's bell).
        await notificationsCollection(app.db).insertOne({ _id: new ObjectId(), userId: kaiba.id, type: 'banlist', seriesId: id, payload: { seriesName: 'Battle City', from: 'Yami', banned: true }, readAt: null, createdAt: at });

        expect((await yami.call('POST', '/api/account/delete', { password: PASSWORD })).statusCode).toBe(204);
        await app.settleBackground();

        // Kaiba still opens the series, with his own cards; it's paused, his, and he is its only member.
        const res = await kaiba.call('GET', `/api/series/${id.toHexString()}`);
        expect(res.statusCode).toBe(200);
        const { series: shown, me } = res.json<SeriesReply>();
        expect(shown.status).toBe('paused');
        expect(shown.ownerId).toBe(kaiba.id.toHexString());
        expect(shown.members).toEqual([expect.objectContaining({ id: kaiba.id.toHexString(), duelistName: 'Kaiba' })]);
        expect(shown.matchHistory.map((m: { winnerId: string | null; loserId: string | null }) => [m.winnerId, m.loserId])).toEqual([[null, kaiba.id.toHexString()], [kaiba.id.toHexString(), null]]);
        expect(me.collection).toEqual({ '89631139|LOB-001|Ultra Rare': 1 });
        expect((await kaiba.call('GET', '/api/series')).json<SeriesListReply>().series).toHaveLength(1);

        // Nothing in the database names Yami any more.
        expect(await seriesPlayersCollection(app.db).countDocuments({ userId: yami.id })).toBe(0);
        expect(await seriesPlayersCollection(app.db).countDocuments({ userId: kaiba.id })).toBe(1);
        expect(await matchReports(app.db).countDocuments({})).toBe(0);
        expect(await duelsCollection(app.db).countDocuments({ $or: [{ 'players.userId': yami.id }, { challengerId: yami.id }] })).toBe(0);
        expect(await duelsCollection(app.db).findOne({ _id: practice })).toMatchObject({ seriesId: null, status: 'finished' });
        expect(await duelsCollection(app.db).countDocuments({ _id: kaibasPractice })).toBe(1);
        const kept = await duelsCollection(app.db).findOne({ _id: played });
        expect(kept!.players).toEqual([{ userId: null, name: FORMER_DUELIST, deckId: null, bot: false }, human(kaiba)]);
        expect(kept).toMatchObject({ status: 'finished', winner: 1, challengerId: null, reason: `${FORMER_DUELIST} surrendered`, setup: { names: [FORMER_DUELIST, 'Kaiba'] } });
        const called = await duelsCollection(app.db).findOne({ _id: open });
        expect(called).toMatchObject({ status: 'cancelled', winner: null });
        expect(called!.openKey).toBeUndefined();
        expect(called!.players[1]).toMatchObject({ userId: null, name: FORMER_DUELIST });

        // Kaiba is told the series paused, by no name; what Yami had told him is gone.
        const told = await notificationsCollection(app.db).find({}).toArray();
        expect(told.every((n) => n.userId.equals(kaiba.id))).toBe(true);
        expect(told.map((n) => [n.type, n.payload.from])).toEqual([['rival-left', 'Your rival']]);
        expect(JSON.stringify(await app.db.collection('duels').find({}, { projection: { answers: 0 } }).toArray())).not.toContain('Yami');
    });
});
