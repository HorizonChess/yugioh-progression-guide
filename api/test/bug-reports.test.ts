import { ObjectId } from 'mongodb';
import type { FastifyInstance } from 'fastify';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { usersCollection } from '../src/auth/users';
import { duelsCollection, type DuelDoc } from '../src/duel/hub';
import { bugPictures, bugReports, REPORTS_A_DAY } from '../src/game/bug-reports';
import { startMongo, testApp } from './helpers';

let mongo: MongoMemoryReplSet;
let app: FastifyInstance;
beforeAll(async () => void (mongo = await startMongo()));
afterAll(() => mongo.stop());
beforeEach(async () => void ({ app } = await testApp(mongo)));
afterEach(() => app.close());

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
async function player(name: string) {
    const res = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: `${name.toLowerCase()}@example.com`, password: 'heart of the cards', duelistName: name } });
    const cookie = `sid=${res.cookies.find((c) => c.name === 'sid')!.value}`;
    return (method: Method, url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
}
const guest = (payload: object) => app.inject({ method: 'POST', url: '/api/bug-reports', payload });
const context = { screen: '/deck-builder', size: '390x780 @2', device: 'A phone', version: 'abc1234' };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
interface Listed { reports: { id: string; from: string; guest: boolean; text: string; hasPicture: boolean; hasDuel: boolean; done: boolean }[]; more: boolean }

describe('bug reports', () => {
    it('a guest can send one with a picture and the duel; only an admin reads it, and is told', async () => {
        const admin = await player('Yugi'), other = await player('Joey');
        await usersCollection(app.db).updateOne({ duelistName: 'Yugi' }, { $set: { role: 'admin' } });
        const duelId = new ObjectId();
        await duelsCollection(app.db).insertOne({ _id: duelId, engineVersion: 'v', setup: { names: ['Mai', 'Tea'], seed: ['1', '2', '3', '4'] }, answers: ['{}', '{}'], players: [] } as unknown as DuelDoc);

        expect((await guest({ text: 'The card vanished', context, image: PNG, duelId: duelId.toHexString() })).statusCode).toBe(201);
        for (const [method, url] of [['GET', ''], ['GET', '/x/picture'], ['GET', '/x/duel'], ['PUT', '/x'], ['DELETE', '/x']] as [Method, string][]) {
            expect((await other(method, `/api/bug-reports${url}`, method === 'PUT' ? { done: true } : undefined)).statusCode).toBe(403);
            expect((await app.inject({ method, url: `/api/bug-reports${url}` })).statusCode).toBe(401);
        }
        const { reports } = (await admin('GET', '/api/bug-reports')).json<Listed>();
        expect(reports).toMatchObject([{ from: 'Guest', guest: true, text: 'The card vanished', hasPicture: true, hasDuel: true, done: false }]);
        const at = `/api/bug-reports/${reports[0]!.id}`;
        expect((await admin('GET', `${at}/picture`)).headers['content-type']).toBe('image/png');
        // The duel can be played again, and says nothing of who played it.
        const duel = await admin('GET', `${at}/duel`);
        expect(duel.json<{ answers: string[] }>().answers).toHaveLength(2);
        expect(duel.body).not.toMatch(/Mai|Tea/);
        await expect.poll(async () => (await admin('GET', '/api/notifications')).json<{ notifications: { type: string }[] }>().notifications.map((n) => n.type)).toEqual(['bug-report']);
        expect((await other('GET', '/api/notifications')).json<{ unread: number }>().unread).toBe(0);

        expect((await admin('PUT', at, { done: true })).json<{ report: { done: boolean } }>().report.done).toBe(true);
        expect((await admin('DELETE', at)).statusCode).toBe(200);
        expect(await bugPictures(app.db).countDocuments()).toBe(0);
    });

    it('turns away an empty one, a file that is not a picture, and a flood', async () => {
        expect((await guest({ text: '  ', context })).statusCode).toBe(400);
        expect((await guest({ text: 'Look at this', context, image: `data:image/png;base64,${Buffer.from('<script>').toString('base64')}` })).statusCode).toBe(400);
        await bugReports(app.db).insertMany(Array.from({ length: REPORTS_A_DAY }, () => ({ _id: new ObjectId(), userId: null, from: 'Guest', text: 'x', context, duel: null, hasPicture: false, done: false, createdAt: new Date() })));
        expect((await guest({ text: 'One more', context })).statusCode).toBe(429);
        for (let i = 0; i < 17; i++) await guest({ text: 'And more', context });
        expect((await guest({ text: 'One too many', context })).json<{ error: string }>().error).toBe('Too Many Requests'); // the route's own limit
    });

    it("is in the player's own data, and goes with their account", async () => {
        const joey = await player('Joey');
        await joey('POST', '/api/bug-reports', { text: 'My dragon is gone', context, image: PNG });
        expect((await joey('GET', '/api/account/export')).body).toContain('My dragon is gone');
        expect((await joey('POST', '/api/account/delete', { password: 'heart of the cards' })).statusCode).toBeLessThan(300);
        expect(await bugReports(app.db).countDocuments()).toBe(0);
        expect(await bugPictures(app.db).countDocuments()).toBe(0);
    });
});
