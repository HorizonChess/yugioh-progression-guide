import type { FastifyInstance } from 'fastify';
import { ObjectId } from 'mongodb';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebPushError } from 'web-push';
import { usersCollection } from '../src/auth/users';
import { NOTIFICATION_SOCKETS_PER_USER } from '../src/game/notifications';
import { pushSender, pushSubscriptions } from '../src/game/push';
import { startMongo, testApp } from './helpers';
import type { NotificationMessage, NotificationsReply, PushMessage, PushKeyReply } from './replies';

let mongo: MongoMemoryReplSet;
let app: FastifyInstance;

beforeAll(async () => {
    mongo = await startMongo();
});
afterAll(async () => {
    await mongo.stop();
});
/** What reached the devices' push services: by endpoint, the message. A device listed in `gone` has unsubscribed. */
let pushed: { endpoint: string; message: PushMessage }[] = [];
const gone = new Set<string>();
beforeEach(async () => {
    pushed = [];
    gone.clear();
    ({ app } = await testApp(mongo, {}, {
        pushDelivery: async (device, body) => {
            if (gone.has(device.endpoint)) throw new WebPushError('Gone', 410, {}, '', device.endpoint);
            pushed.push({ endpoint: device.endpoint, message: JSON.parse(body) as PushMessage });
        },
    }));
});
afterEach(async () => {
    await app.close();
});

async function player(name: string) {
    const res = await app.inject({
        method: 'POST',
        url: '/api/auth/signup',
        payload: { email: `${name.toLowerCase()}@example.com`, password: 'heart of the cards', duelistName: name },
    });
    const user = await usersCollection(app.db).findOne({ duelistName: name });
    return { cookie: `sid=${res.cookies.find((c) => c.name === 'sid')!.value}`, id: user!._id };
}

const SERIES = new ObjectId();
const list = (cookie: string) => app.inject({ url: '/api/notifications', headers: { cookie } });
// The injected upgrade has no socket of its own; the rate limiter needs an address.
const live = (headers: Record<string, string> = {}) =>
    app.injectWS('/api/notifications/live', { headers, socket: { remoteAddress: '127.0.0.1' } } as never);

describe('notifications', () => {
    it('lists only your own, newest first, and marks them read', async () => {
        const yami = await player('Yami');
        const kaiba = await player('Kaiba');
        await app.notifier.send(yami.id, 'invite', SERIES, { from: 'Kaiba' });
        await app.notifier.send(yami.id, 'snatched', SERIES, { from: 'Kaiba', cardId: 46986414 });
        await app.notifier.send(kaiba.id, 'invite', SERIES, { from: 'Yami' });

        const mine = (await list(yami.cookie)).json<NotificationsReply>();
        expect(mine.unread).toBe(2);
        expect(mine.notifications.map((n: { type: string }) => n.type)).toEqual(['snatched', 'invite']);
        expect(mine.notifications[0]).toMatchObject({ seriesId: SERIES.toHexString(), payload: { cardId: 46986414 }, read: false });

        const first = mine.notifications[0]!.id;
        await app.inject({ method: 'POST', url: '/api/notifications/read', headers: { cookie: yami.cookie }, payload: { ids: [first] } });
        expect((await list(yami.cookie)).json<NotificationsReply>().unread).toBe(1);
        // Someone else's id marks nothing of theirs.
        const theirs = (await list(kaiba.cookie)).json<NotificationsReply>().notifications[0]!.id;
        await app.inject({ method: 'POST', url: '/api/notifications/read', headers: { cookie: yami.cookie }, payload: { ids: [theirs] } });
        expect((await list(kaiba.cookie)).json<NotificationsReply>().unread).toBe(1);
        await app.inject({ method: 'POST', url: '/api/notifications/read', headers: { cookie: yami.cookie } });
        expect((await list(yami.cookie)).json<NotificationsReply>().unread).toBe(0);
        expect((await list('')).statusCode).toBe(401);
    });

    it('pushes new ones live to every open socket of that player only', async () => {
        const yami = await player('Yami');
        const kaiba = await player('Kaiba');
        const tabs = await Promise.all([1, 2].map(() => live({ cookie: yami.cookie })));
        const other = await live({ cookie: kaiba.cookie });
        const received = tabs.map((ws) => new Promise<string>((resolve) => ws.once('message', (data) => resolve(String(data)))));
        let kaibaGotOne = false;
        other.on('message', () => (kaibaGotOne = true));

        await app.notifier.send(yami.id, 'report', SERIES, { from: 'Kaiba', setName: 'Metal Raiders' });
        for (const message of await Promise.all(received)) {
            expect((JSON.parse(message) as NotificationMessage).notification).toMatchObject({ type: 'report', payload: { setName: 'Metal Raiders' } });
        }
        expect(kaibaGotOne).toBe(false);
        for (const ws of [...tabs, other]) ws.terminate();
    });

    it('opens only so many live sockets for one player, and hangs up on one that floods it', async () => {
        const yami = await player('Yami');
        const kaiba = await player('Kaiba');
        const tabs: Awaited<ReturnType<typeof live>>[] = [];
        for (let i = 0; i < NOTIFICATION_SOCKETS_PER_USER; i++) tabs.push(await live({ cookie: yami.cookie }));
        // One too many is refused before it opens; another player's is not.
        await expect(live({ cookie: yami.cookie })).rejects.toThrow(/429/);
        const other = await live({ cookie: kaiba.cookie });
        // A tab closed makes room for another.
        tabs[0]!.terminate();
        await vi.waitFor(() => expect(app.notifier.listening(yami.id)).toBe(NOTIFICATION_SOCKETS_PER_USER - 1));
        const flooder = await live({ cookie: yami.cookie });

        // The page never says anything on this socket: one that keeps talking is closed.
        const hungUp = new Promise<number>((resolve) => flooder.once('close', (code: number) => resolve(code)));
        for (let i = 0; i < 50; i++) flooder.send('hello');
        expect(await hungUp).toBe(1008);
        // The rest still hear what happens.
        const heard = new Promise<string>((resolve) => tabs[1]!.once('message', (data) => resolve(String(data))));
        await app.notifier.send(yami.id, 'invite', SERIES, { from: 'Kaiba' });
        expect((JSON.parse(await heard) as NotificationMessage).notification).toMatchObject({ type: 'invite' });
        for (const ws of [...tabs, other]) ws.terminate();
    });

    it('refuses sockets from signed-out visitors and other sites', async () => {
        const yami = await player('Yami');
        await expect(live()).rejects.toThrow(/401/);
        await expect(live({ cookie: yami.cookie, origin: 'https://evil.example' })).rejects.toThrow(/403/);
    });

    it('pushes them to the devices a player switched them on for, and forgets a device that unsubscribed', async () => {
        const yami = await player('Yami');
        const kaiba = await player('Kaiba');
        const subscribe = (cookie: string, endpoint: string) =>
            app.inject({ method: 'POST', url: '/api/push/subscriptions', headers: { cookie }, payload: { endpoint, keys: { p256dh: 'BPk3', auth: 'a1' }, expirationTime: null } });
        expect((await app.inject({ url: '/api/push/key' })).json<PushKeyReply>().key).toMatch(/^[A-Za-z0-9_-]{80,}$/);
        expect((await subscribe('', 'https://fcm.googleapis.com/fcm/send/none')).statusCode).toBe(401);
        expect((await subscribe(yami.cookie, 'http://fcm.googleapis.com/fcm/send/plain')).statusCode).toBe(400);
        for (const endpoint of ['https://fcm.googleapis.com/fcm/send/phone', 'https://fcm.googleapis.com/fcm/send/laptop']) expect((await subscribe(yami.cookie, endpoint)).statusCode).toBe(204);
        expect((await subscribe(kaiba.cookie, 'https://fcm.googleapis.com/fcm/send/kaiba')).statusCode).toBe(204);

        await app.notifier.send(yami.id, 'duel-challenge', SERIES, { from: 'Kaiba', setName: 'Metal Raiders', duelId: 'd1' });
        expect(pushed.map((p) => p.endpoint).sort()).toEqual(['https://fcm.googleapis.com/fcm/send/laptop', 'https://fcm.googleapis.com/fcm/send/phone']);
        const id = (await list(yami.cookie)).json<NotificationsReply>().notifications[0]!.id;
        expect(pushed[0]!.message).toEqual({ id, title: 'Duel challenge', body: 'Kaiba challenges you to a duel on Metal Raiders!', tag: 'duel:d1', url: `?notification=${id}` });

        // The laptop unsubscribed in the browser: the push service says so, and it's dropped.
        pushed = [];
        gone.add('https://fcm.googleapis.com/fcm/send/laptop');
        await app.notifier.send(yami.id, 'banlist', SERIES, { from: 'Kaiba', seriesName: 'Battle City', banned: true });
        expect(pushed.map((p) => p.endpoint)).toEqual(['https://fcm.googleapis.com/fcm/send/phone']);
        expect(await pushSubscriptions(app.db).countDocuments({ userId: yami.id })).toBe(1);

        // Yami turns them off on the phone; then Kaiba, signed in on it, turns them on: it's his now.
        await app.inject({ method: 'DELETE', url: '/api/push/subscriptions', headers: { cookie: yami.cookie }, payload: { endpoint: 'https://fcm.googleapis.com/fcm/send/phone' } });
        await subscribe(kaiba.cookie, 'https://fcm.googleapis.com/fcm/send/phone');
        pushed = [];
        await app.notifier.send(yami.id, 'invite', SERIES, { from: 'Kaiba', seriesName: 'Battle City' });
        expect(pushed).toEqual([]);
        await app.notifier.send(kaiba.id, 'invite', SERIES, { from: 'Yami', seriesName: 'Battle City' });
        expect(pushed.map((p) => p.endpoint).sort()).toEqual(['https://fcm.googleapis.com/fcm/send/kaiba', 'https://fcm.googleapis.com/fcm/send/phone']);
    });

    it('reaches a device once, though the game is installed on it from two addresses', async () => {
        const yami = await player('Yami'), at = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`;
        const subscribe = (name: string, origin: string | undefined, agent: string) =>
            pushSubscriptions(app.db).updateOne({ endpoint: at(name) }, { $set: { userId: yami.id, keys: { p256dh: 'BPk3', auth: 'a1' }, userAgent: agent, ...(origin ? { site: origin } : {}) } }, { upsert: true });
        await subscribe('old-app', undefined, 'phone');
        await subscribe('laptop', undefined, 'laptop');
        await subscribe('twin-phone', 'https://ygo.test', 'phone');
        const res = await app.inject({ method: 'POST', url: '/api/push/subscriptions', headers: { cookie: yami.cookie, host: 'ygo.test', origin: 'https://ygo.test', 'user-agent': 'phone' }, payload: { endpoint: at('new-app'), keys: { p256dh: 'BPk3', auth: 'a1' } } });
        expect(res.statusCode).toBe(204);
        expect((await pushSubscriptions(app.db).find({ userId: yami.id }).toArray()).map((d) => d.endpoint).sort()).toEqual([at('laptop'), at('new-app'), at('twin-phone')]);
    });

    it('signs pushes as the site when it has a public https address, else as the game', () => {
        expect(pushSender('https://ygo.onrender.com/')).toBe('https://ygo.onrender.com');
        for (const local of ['http://localhost:4000', 'https://localhost', 'http://ygo.example', undefined]) expect(pushSender(local)).toMatch(/^https:\/\/github\.com\//);
    });
});
