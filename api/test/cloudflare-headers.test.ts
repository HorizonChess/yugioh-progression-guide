import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startMongo, testApp } from './helpers';

let mongo: MongoMemoryReplSet;
beforeAll(async () => {
    mongo = await startMongo();
});
afterAll(async () => {
    await mongo.stop();
});

it("gives Cloudflare's copy of the site the security headers the server sends", async () => {
    const script = pathToFileURL(path.resolve(import.meta.dirname, '../../web/scripts/cloudflare-headers.mjs')).href;
    const { securityHeaders } = (await import(script)) as { securityHeaders: (imageHost: string) => Record<string, string> };
    const host = 'https://images.example';
    const { app } = await testApp(mongo, { IMAGE_HOST: host });
    const { headers } = await app.inject({ url: '/api/health' });
    const ours = securityHeaders(host);
    const own = Object.keys(headers).filter((h) => !/^(content-type|content-length|date|connection|vary|cache-control|x-ratelimit-.*)$/.test(h));
    expect(Object.fromEntries(own.map((h) => [h, headers[h]]))).toEqual(ours);
    await app.close();
});
