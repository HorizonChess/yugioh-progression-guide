import { MongoClient, type Db } from 'mongodb';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Mail } from '../src/mail/mailer';
import { countTraffic, sentBytes } from '../src/traffic';
import { startMongo } from './helpers';

let mongo: MongoMemoryReplSet, client: MongoClient, db: Db;
beforeAll(async () => {
    mongo = await startMongo();
    client = await MongoClient.connect(mongo.getUri());
});
afterAll(async () => {
    await client.close();
    await mongo.stop();
});
beforeEach(async () => {
    db = client.db(`traffic-${crypto.randomUUID()}`);
    await db.collection('users').insertMany([
        { email: 'owner@example.com', role: 'admin', emailVerified: true },
        { email: 'player@example.com', role: 'user', emailVerified: true },
    ]);
});

describe('traffic', () => {
    it("reads what the machine has sent, its own loopback aside", () => {
        const text = 'Inter-|   Receive  |  Transmit\n face |bytes packets|bytes packets\n    lo: 9 1 0 0 0 0 0 0 9 1 0 0 0 0 0 0\n  eth0: 500 2 0 0 0 0 0 0 1234 3 0 0 0 0 0 0\n  eth1:7 2 0 0 0 0 0 0 66 3 0 0 0 0 0 0\n';
        expect(sentBytes(text)).toBe(1300);
        expect(sentBytes('')).toBeNull();
    });

    it('tells the admins once at 50% and once at 80%, each month anew', async () => {
        const mails: Mail[] = [];
        const mailer = { send: async (m: Mail) => void mails.push(m) };
        const add = (gb: number, day = '2027-01-10') => countTraffic(db, mailer, gb * 1e9, 5, new Date(day));
        expect(await add(2)).toBe(2e9);
        expect(mails).toHaveLength(0);
        await add(0.6);
        await add(0.6);
        expect(mails.map((m) => m.to)).toEqual(['owner@example.com']);
        expect(mails[0]!.subject).toContain('50%');
        await add(1);
        await add(1);
        expect(mails).toHaveLength(2);
        expect(mails[1]!.subject).toContain('80%');
        await add(3, '2027-02-01');
        expect(mails).toHaveLength(3);
    });

    it("tries again when the message couldn't be sent", async () => {
        await expect(countTraffic(db, { send: async () => { throw new Error('down'); } }, 3e9, 5)).rejects.toThrow('down');
        const mails: Mail[] = [];
        await countTraffic(db, { send: async (m) => void mails.push(m) }, 1, 5);
        expect(mails).toHaveLength(1);
    });
});
