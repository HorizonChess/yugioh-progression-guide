import type { FastifyInstance } from 'fastify';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cardSetsCollection } from '../src/cards/sync';
import { startMongo, testApp } from './helpers';
import type { InviteCodeReply, MeReply, NewSeriesReply, SeriesReply, UserReply } from './replies';

let mongo: MongoMemoryReplSet;
let app: FastifyInstance;
beforeAll(async () => {
    mongo = await startMongo();
});
afterAll(async () => {
    await mongo.stop();
});
beforeEach(async () => {
    ({ app } = await testApp(mongo));
});
afterEach(async () => {
    await app.close();
});

async function player(name: string) {
    const res = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: `${name.toLowerCase()}@example.com`, password: 'heart of the cards', duelistName: name } });
    const cookie = `sid=${res.cookies.find((c) => c.name === 'sid')!.value}`;
    const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    return { id: res.json<UserReply>().user.id, call };
}

/** The smallest PNG there is (one pixel), and its data: URL. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const dataUrl = (type: string, bytes: Buffer) => `data:${type};base64,${bytes.toString('base64')}`;

describe('a duelist\'s photo', () => {
    it('is set, shown to the account and to a rival in the series, served, and taken away', async () => {
        const yami = await player('Yami');
        const kaiba = await player('Kaiba');
        expect((await yami.call('GET', '/api/auth/me')).json<MeReply>().user!.avatar).toBeNull();
        expect((await app.inject({ method: 'GET', url: `/api/avatars/${yami.id}` })).statusCode).toBe(404);

        const set = await yami.call('PUT', '/api/profile/avatar', { image: dataUrl('image/png', PNG) });
        expect(set.statusCode).toBe(200);
        const at = set.json<UserReply>().user.avatar;
        expect(at).toBeTypeOf('number');
        expect((await yami.call('GET', '/api/auth/me')).json<MeReply>().user!.avatar).toBe(at);

        // Anyone holding the id can fetch the picture (no cookie), from another origin too, and keep it.
        const served = await app.inject({ method: 'GET', url: `/api/avatars/${yami.id}?v=${at}` });
        expect(served.statusCode).toBe(200);
        expect(served.headers['content-type']).toBe('image/png');
        expect(served.headers['cache-control']).toContain('immutable');
        expect(served.headers['cross-origin-resource-policy']).toBe('cross-origin');
        expect(served.rawPayload.equals(PNG)).toBe(true);

        // A rival in a series sees it on the member; the one without a photo has none.
        await cardSetsCollection(app.db).insertOne({ _id: 'Legend of Blue Eyes White Dragon', set_name: 'Legend of Blue Eyes White Dragon', set_code: 'LOB', num_of_cards: 100, tcg_date: '2002-03-08' } as never);
        const id = (await yami.call('POST', '/api/series', { name: 'Battle City', mode: 'duo', startSetIndex: 0, packsPerSet: 12 })).json<NewSeriesReply>().series.id;
        const { code } = (await yami.call('POST', `/api/series/${id}/invites`)).json<InviteCodeReply>();
        await kaiba.call('POST', '/api/invites/accept', { code });
        const members = (await kaiba.call('GET', `/api/series/${id}`)).json<SeriesReply>().series.members;
        expect(members.find((m: { id: string }) => m.id === yami.id)!.avatar).toBe(at);
        expect(members.find((m: { id: string }) => m.id === kaiba.id)!.avatar).toBeNull();

        expect((await yami.call('DELETE', '/api/profile/avatar')).json<UserReply>().user.avatar).toBeNull();
        expect((await app.inject({ method: 'GET', url: `/api/avatars/${yami.id}` })).statusCode).toBe(404);
    });

    it('refuses what isn\'t a small picture, and anyone not signed in', async () => {
        const yami = await player('Yami');
        const put = (image: unknown) => yami.call('PUT', '/api/profile/avatar', { image } as object);
        // Not signed in.
        expect((await app.inject({ method: 'PUT', url: '/api/profile/avatar', payload: { image: dataUrl('image/png', PNG) } })).statusCode).toBe(401);
        // A type that could carry a script, bytes that aren't what they say, too heavy, not a data: URL at all.
        expect((await put(dataUrl('image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')))).statusCode).toBe(400);
        expect((await put(dataUrl('image/jpeg', PNG))).statusCode).toBe(400);
        expect((await put(dataUrl('image/png', Buffer.concat([PNG, Buffer.alloc(100 * 1024)])))).statusCode).toBe(400);
        expect((await put('https://example.com/me.png')).statusCode).toBe(400);
        expect((await yami.call('GET', '/api/auth/me')).json<MeReply>().user!.avatar).toBeNull();
        // Ids that aren't ids find nothing.
        expect((await app.inject({ method: 'GET', url: '/api/avatars/nobody' })).statusCode).toBe(404);
    });
});
