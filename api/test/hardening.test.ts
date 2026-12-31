import Fastify, { type FastifyInstance } from 'fastify';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { LOGIN_FAILURES, LOGIN_WINDOW_MS, clearLoginFailures, loginKey, loginLocked, mayMail, noteLoginFailure } from '../src/auth/throttles';
import { PRODUCTION_PROXIES, hopsTrusted, loadConfig } from '../src/config';
import { SERVER_ERROR, errorHandler } from '../src/errors';
import { PUSH_DEVICES_PER_USER, isPushEndpoint, pushSubscriptions } from '../src/game/push';
import { loggedUrl, logRequest } from '../src/logging';
import type { Mail } from '../src/mail/mailer';
import { nextSegmentRewrite } from '../src/static-site';
import { startMongo, testApp } from './helpers';
import type { ErrorReply, UserReply } from './replies';

/*
 * The guards against abuse that aren't part of any one feature: what the server refuses, holds
 * back or keeps out of its logs.
 */

let mongo: MongoMemoryReplSet;
let app: FastifyInstance | undefined;

beforeAll(async () => {
    mongo = await startMongo();
});
afterAll(async () => {
    await mongo.stop();
});
afterEach(async () => {
    await app?.close();
    app = undefined;
});

const post = (url: string, payload?: unknown, cookie?: string) =>
    app!.inject({ method: 'POST', url, payload: payload as object, ...(cookie ? { headers: { cookie } } : {}) });
const yami = { email: 'yami@example.com', password: 'heart of the cards', duelistName: 'Yami' };
const signUp = async (who = yami) => `sid=${(await post('/api/auth/signup', who)).cookies.find((c) => c.name === 'sid')!.value}`;

describe('a URL that can\'t be read', () => {
    it('is left as it came by the segment rewrite, which never throws', () => {
        const rewrite = nextSegmentRewrite('.');
        for (const url of ['/menu/%E0%A4%A/__next.a.b.txt', '/%/__next.a.b.txt?x=%', '/menu/__next.%ZZ.b.txt']) expect(rewrite(url)).toBe(url);
    });

    it('gets an error answer from the server, which stays up', async () => {
        ({ app } = await testApp(mongo, { WEB_DIST: '.' }));
        const res = await app.inject({ url: '/menu/%E0%A4%A/__next.a.b.txt' });
        expect(res.statusCode).toBeGreaterThanOrEqual(400);
        expect(res.statusCode).toBeLessThan(500);
        expect((await app.inject({ url: '/api/health' })).statusCode).toBe(200);
    });
});

describe('TRUST_PROXY', () => {
    const config = (value?: string) => loadConfig({ MONGODB_URI: 'mongodb://x', ...(value === undefined ? {} : { TRUST_PROXY: value }) }).TRUST_PROXY;
    /** The address a server with that setting takes for a client behind `forwarded`. */
    async function clientSeen(trustProxy: ReturnType<typeof config> | string[], forwarded: string) {
        const server = Fastify({ trustProxy: trustProxy ?? false });
        server.get('/', async (request) => request.ip);
        const res = await server.inject({ url: '/', headers: { 'x-forwarded-for': forwarded }, remoteAddress: '10.0.0.9' });
        await server.close();
        return res.body;
    }

    it('reads true/false, a number of proxies, or their addresses, and refuses anything else', () => {
        expect(config()).toBeUndefined();
        expect(config('')).toBeUndefined();
        expect(config('true')).toBe(true);
        expect(config('false')).toBe(false);
        expect(config('2')).toBeTypeOf('function');
        expect(config('10.0.0.0/8, 127.0.0.1')).toEqual(['10.0.0.0/8', '127.0.0.1']);
        expect(() => config('yes please')).toThrow(/TRUST_PROXY/);
    });

    it('with a number of proxies, takes the address just beyond them: one a client forged further out is not believed', async () => {
        // forged by the client, the client as the outer proxy saw it, the outer proxy as the inner one saw it
        const forwarded = '203.0.113.99, 198.51.100.7, 172.16.0.1';
        expect(await clientSeen(config('true'), forwarded)).toBe('203.0.113.99');
        expect(await clientSeen(config('2'), forwarded)).toBe('198.51.100.7');
        expect(await clientSeen(config('1'), forwarded)).toBe('172.16.0.1');
        expect(await clientSeen(config('false'), forwarded)).toBe('10.0.0.9');
        expect(await clientSeen(config('10.0.0.0/8,172.16.0.0/12'), forwarded)).toBe('198.51.100.7');
        expect(hopsTrusted(2)('anything', 1)).toBe(true);
        expect(hopsTrusted(2)('anything', 2)).toBe(false);
    });

    it('in production, unset, takes the address Cloudflare saw: not one the client wrote before it', async () => {
        // forged by the client, the client as Cloudflare saw it, Cloudflare as the host's proxy saw it
        expect(await clientSeen(PRODUCTION_PROXIES, '203.0.113.99, 198.51.100.7, 162.158.10.4')).toBe('198.51.100.7');
        expect(await clientSeen(PRODUCTION_PROXIES, '198.51.100.7, 172.70.1.2')).toBe('198.51.100.7');
    });
});

describe('the request log', () => {
    it('leaves query strings out: they carry tokens and codes', () => {
        expect(loggedUrl('/api/duels/abc/live?token=SECRET&after=3')).toBe('/api/duels/abc/live?…');
        expect(loggedUrl('/auth/?reset=SECRET')).not.toContain('SECRET');
        expect(loggedUrl('/api/health')).toBe('/api/health');
        expect(loggedUrl(undefined)).toBe('');
    });

    it('writes a request with its path and the address taken for the client', () => {
        const line = logRequest({ method: 'GET', url: '/join/?code=SECRET', headers: {}, host: 'game.example', ip: '198.51.100.7', socket: { remotePort: 4242 } });
        expect(line).toEqual({ method: 'GET', url: '/join/?…', version: undefined, host: 'game.example', remoteAddress: '198.51.100.7', remotePort: 4242 });
    });

    it('is what the server logs requests with', async () => {
        const lines: string[] = [];
        const server = Fastify({ logger: { serializers: { req: logRequest }, stream: { write: (line: string) => void lines.push(line) } } });
        server.get('/thing', async () => 'ok');
        await server.inject({ url: '/thing?token=SECRET' });
        await server.close();
        const incoming = lines.map((line) => JSON.parse(line) as { req?: { url: string } }).find((line) => line.req);
        expect(incoming!.req!.url).toBe('/thing?…');
        expect(lines.join('')).not.toContain('SECRET');
    });
});

describe('a failure inside the server', () => {
    const server = () => {
        const s = Fastify();
        s.setErrorHandler(errorHandler);
        s.get('/broken', async () => {
            throw new Error('E11000 duplicate key error collection: ygo.users index: email_1');
        });
        s.get('/teapot', async () => {
            throw Object.assign(new Error('No coffee here'), { statusCode: 418 });
        });
        s.post('/echo', async (request) => request.body);
        return s;
    };

    it('is answered with a plain message, nothing of what went wrong', async () => {
        const s = server();
        const res = await s.inject({ url: '/broken' });
        expect(res.statusCode).toBe(500);
        expect(res.json()).toEqual(SERVER_ERROR);
        expect(res.body).not.toContain('E11000');
        await s.close();
    });

    it('leaves the client\'s own mistakes (4xx) said as they were', async () => {
        const s = server();
        const teapot = await s.inject({ url: '/teapot' });
        expect(teapot.statusCode).toBe(418);
        expect(teapot.json()).toMatchObject({ statusCode: 418, message: 'No coffee here' });
        const badJson = await s.inject({ method: 'POST', url: '/echo', headers: { 'content-type': 'application/json' }, payload: '{nope' });
        expect(badJson.statusCode).toBe(400);
        expect(badJson.json()).toMatchObject({ statusCode: 400, error: 'Bad Request' });
        await s.close();
    });

    it('keeps the app\'s own answers: bad JSON is a 400, a rate limit a 429, a miss a 404', async () => {
        ({ app } = await testApp(mongo));
        const badJson = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'content-type': 'application/json' }, payload: '{nope' });
        expect(badJson.statusCode).toBe(400);
        expect(badJson.json<UserReply>()).toMatchObject({ statusCode: 400, error: 'Bad Request' });
        const tries = [];
        for (let i = 0; i < 7; i++) tries.push(await post('/api/auth/password/forgot', { email: 'nobody@example.com' }));
        expect(tries.at(-1)!.statusCode).toBe(429);
        expect(tries.at(-1)!.json()).toMatchObject({ statusCode: 429, error: 'Too Many Requests' });
        expect((await app.inject({ url: '/api/nope' })).json()).toEqual({ error: 'Not Found' });
    });
});

describe('email to one address', () => {
    let sent: Mail[];
    const withMail = async (env: Record<string, string> = {}) => {
        sent = [];
        ({ app } = await testApp(mongo, env, { mailer: { send: async (mail) => void sent.push(mail) } }));
    };
    const linkToken = (mail: Mail) => new URL(/https?:\/\/\S+/.exec(mail.text)![0]).searchParams.get('verify');

    it('is held back for a while after each message, whichever form asks, without saying so to a stranger', async () => {
        await withMail();
        const cookie = await signUp();
        await app!.settleBackground();
        expect(sent).toHaveLength(1);

        // Asked again at once by the account itself: told to wait, and the link already sent still works.
        const again = await post('/api/auth/verify/send', undefined, cookie);
        expect(again.statusCode).toBe(429);
        expect(again.json<ErrorReply>().error).toMatch(/moment ago/);
        // "Forgot password" from anyone: the same 204 as ever, and no second message.
        expect((await post('/api/auth/password/forgot', { email: yami.email })).statusCode).toBe(204);
        expect((await post('/api/auth/password/forgot', { email: 'nobody@example.com' })).statusCode).toBe(204);
        await app!.settleBackground();
        expect(sent).toHaveLength(1);
        expect((await post('/api/auth/verify', { token: linkToken(sent[0]!) })).statusCode).toBe(204);
        // Nothing is kept for an address that has no account.
        expect(await app!.db.collection('mailSends').countDocuments()).toBe(1);
        expect(JSON.stringify(await app!.db.collection('mailSends').find().toArray())).not.toContain('yami@');
    });

    it('is let through again once the pause has passed, up to so many a day', async () => {
        await withMail();
        const limits = { cooldownMs: 120_000, perDay: 3 };
        const t0 = Date.now();
        const at = (minutes: number) => new Date(t0 + minutes * 60_000);
        expect(await mayMail(app!.db, 'Kaiba@Example.com', limits, at(0))).toBe(true);
        expect(await mayMail(app!.db, 'kaiba@example.com', limits, at(1))).toBe(false);
        expect(await mayMail(app!.db, 'kaiba@example.com', limits, at(2.1))).toBe(true);
        expect(await mayMail(app!.db, 'kaiba@example.com', limits, at(5))).toBe(true);
        // The day's share is used up, however long the pauses.
        expect(await mayMail(app!.db, 'kaiba@example.com', limits, at(60))).toBe(false);
        expect(await mayMail(app!.db, 'kaiba@example.com', limits, at(23 * 60))).toBe(false);
        // A day after the first, there's room for one again. Other addresses were never held back.
        expect(await mayMail(app!.db, 'kaiba@example.com', limits, at(24 * 60 + 1))).toBe(true);
        expect(await mayMail(app!.db, 'joey@example.com', limits, at(0))).toBe(true);
    });

    it('lets only one of several asked for at the same moment through', async () => {
        await withMail();
        const asked = await Promise.all(Array.from({ length: 8 }, () => mayMail(app!.db, 'mai@example.com', { cooldownMs: 120_000, perDay: 8 })));
        expect(asked.filter(Boolean)).toHaveLength(1);
    });
});

describe('wrong passwords for one account', () => {
    const tryLogin = (identifier: string, password = 'not the password') => post('/api/auth/login', { identifier, password });
    /** Wrong passwords that came from many addresses (the per-address limit would stop one long before). */
    const failed = async (key: string, times: number, at = new Date()) => {
        for (let i = 0; i < times; i++) await noteLoginFailure(app!.db, key, at);
    };
    const keyOf = async (name: string) => loginKey((await app!.db.collection('users').findOne({ duelistName: name }))?._id, name);

    it('stop being looked at after too many, the right one included, by name or by email', async () => {
        ({ app } = await testApp(mongo));
        await signUp();
        await failed(await keyOf('Yami'), LOGIN_FAILURES - 1);
        // One short: still looked at.
        expect((await tryLogin('yami')).statusCode).toBe(401);
        // That was the last one: now even the right password is refused, under either name.
        const refused = await tryLogin('yami', yami.password);
        expect(refused.statusCode).toBe(429);
        expect(refused.cookies.find((c) => c.name === 'sid')).toBeUndefined();
        expect((await tryLogin(yami.email, yami.password)).statusCode).toBe(429);
    });

    it('are refused the same way for a name with no account', async () => {
        ({ app } = await testApp(mongo));
        await signUp();
        await failed(await keyOf('Yami'), LOGIN_FAILURES);
        await failed(loginKey(null, 'Nobody'), LOGIN_FAILURES);
        const [real, made] = [await tryLogin('yami'), await tryLogin('nobody')];
        expect(real.statusCode).toBe(429);
        expect(made.statusCode).toBe(429);
        expect(made.json()).toEqual(real.json());
    });

    it('are forgotten after the window, and attempts made while refused don\'t stretch it', async () => {
        ({ app } = await testApp(mongo));
        await signUp();
        const key = await keyOf('Yami');
        const start = new Date(Date.now() - LOGIN_WINDOW_MS + 5_000);
        await failed(key, LOGIN_FAILURES, start);
        // Refused attempts all through the window...
        for (let i = 0; i < 3; i++) expect((await tryLogin('yami')).statusCode).toBe(429);
        // ...and it still ends when it was going to: one window after the last wrong password.
        expect(await loginLocked(app.db, key, new Date(start.getTime() + LOGIN_WINDOW_MS - 1))).toBe(true);
        expect(await loginLocked(app.db, key, new Date(start.getTime() + LOGIN_WINDOW_MS + 1))).toBe(false);
        // After it, the count starts over: one more wrong password doesn't lock again.
        await noteLoginFailure(app.db, key, new Date(start.getTime() + LOGIN_WINDOW_MS + 2));
        expect(await loginLocked(app.db, key, new Date(start.getTime() + LOGIN_WINDOW_MS + 3))).toBe(false);
    });

    it('are wiped by the right password, and by a password reset', async () => {
        ({ app } = await testApp(mongo));
        await signUp();
        const key = await keyOf('Yami');
        await failed(key, LOGIN_FAILURES - 1);
        expect((await tryLogin('yami', yami.password)).statusCode).toBe(200);
        expect(await app.db.collection('loginFailures').countDocuments()).toBe(0);

        await failed(key, LOGIN_FAILURES);
        expect(await loginLocked(app.db, key)).toBe(true);
        await clearLoginFailures(app.db, key);
        expect((await tryLogin('yami', yami.password)).statusCode).toBe(200);
    });
});

describe('push subscriptions', () => {
    const subscribe = (cookie: string, endpoint: string) => post('/api/push/subscriptions', { endpoint, keys: { p256dh: 'BPk3', auth: 'a1' } }, cookie);

    it('are only taken at the browsers\' push services, over https', async () => {
        for (const ok of [
            'https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc', 'https://web.push.apple.com/abc',
            'https://wns2-par02p.notify.windows.com/w/?token=abc', 'https://db5p.notify.windows.com/w/?token=abc',
        ]) expect(isPushEndpoint(ok), ok).toBe(true);
        for (const bad of [
            'http://fcm.googleapis.com/fcm/send/abc', 'https://push.example/abc', 'https://127.0.0.1/abc', 'https://localhost:4000/api/health', 'https://169.254.169.254/latest/meta-data',
            'https://fcm.googleapis.com.evil.example/abc', 'https://evilfcm.googleapis.com.example/abc', 'https://notfcm.googleapis.com/abc', 'https://fcm.googleapis.com:8443/abc',
            'https://user:pass@fcm.googleapis.com/abc', 'https://evil.example/?x=fcm.googleapis.com', 'not a url',
        ]) expect(isPushEndpoint(bad), bad).toBe(false);

        ({ app } = await testApp(mongo));
        const cookie = await signUp();
        expect((await subscribe(cookie, 'https://internal.example/hook')).statusCode).toBe(400);
        expect((await subscribe(cookie, 'https://169.254.169.254/latest')).statusCode).toBe(400);
        expect((await subscribe(cookie, 'https://updates.push.services.mozilla.com/wpush/v2/abc')).statusCode).toBe(204);
        expect(await pushSubscriptions(app.db).countDocuments()).toBe(1);
    });

    it('are never called anywhere else, whatever is in storage from before', async () => {
        const called: string[] = [];
        ({ app } = await testApp(mongo, {}, { pushDelivery: async (device) => void called.push(device.endpoint) }));
        await signUp();
        const user = await app.db.collection('users').findOne({ duelistName: 'Yami' });
        await pushSubscriptions(app.db).insertMany(['https://10.0.0.5/internal', 'https://fcm.googleapis.com/fcm/send/real'].map((endpoint) => ({ userId: user!._id, endpoint, keys: { p256dh: 'k', auth: 'a' }, createdAt: new Date() })) as never);
        await app.pusher.send(user!._id, { id: '1', title: 't', body: 'b', tag: 'x', url: '' });
        expect(called).toEqual(['https://fcm.googleapis.com/fcm/send/real']);
    });

    it('are kept for a player\'s latest devices only: past so many, the oldest make way', async () => {
        ({ app } = await testApp(mongo));
        const cookie = await signUp();
        for (let i = 0; i < PUSH_DEVICES_PER_USER + 2; i++) {
            expect((await subscribe(cookie, `https://fcm.googleapis.com/fcm/send/device-${i}`)).statusCode).toBe(204);
            // (Apart in time, as devices are: the order is by when each was subscribed.)
            await new Promise((resolve) => setTimeout(resolve, 3));
        }
        const kept = (await pushSubscriptions(app.db).find().toArray()).map((d) => d.endpoint.split('-').pop()).sort((a, b) => Number(a) - Number(b));
        expect(kept).toEqual(Array.from({ length: PUSH_DEVICES_PER_USER }, (_v, i) => String(i + 2)));
    });
});

describe('moving guest saves in', () => {
    it('is only let through a few times a minute', async () => {
        ({ app } = await testApp(mongo));
        const cookie = await signUp();
        const codes = [];
        for (let i = 0; i < 12; i++) codes.push((await post('/api/series/import', { nope: true }, cookie)).statusCode);
        expect(codes.slice(0, 10).every((code) => code === 400)).toBe(true);
        expect(codes.slice(10)).toEqual([429, 429]);
    });
});
