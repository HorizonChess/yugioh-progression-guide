import { readFile } from 'node:fs/promises';
import type { Db } from 'mongodb';
import type { FastifyInstance } from 'fastify';
import type { UserDoc } from './auth/users';
import type { Mailer } from './mail/mailer';

/** Shares of the month's allowance at which the admins are told. */
const MARKS = [80, 50] as const;
const EVERY_MS = 5 * 60_000;
const GB = 1e9;

interface TrafficDoc {
    /** The month, as 2027-01 (UTC). */
    _id: string;
    sent: number;
    told?: number[];
}
export const trafficCollection = (db: Db) => db.collection<TrafficDoc>('traffic');

/** Bytes this machine has sent over its network since it started (Linux), or null where that can't be read. */
export function sentBytes(procNetDev: string): number | null {
    const lines = procNetDev.split('\n').flatMap((line) => {
        const m = /^\s*([^:\s]+):\s*(.+)$/.exec(line);
        return m && m[1] !== 'lo' ? [Number(m[2]!.trim().split(/\s+/)[8])] : [];
    });
    return lines.length && lines.every(Number.isFinite) ? lines.reduce((a, b) => a + b, 0) : null;
}
const readSent = () => readFile('/proc/net/dev', 'utf8').then(sentBytes, () => null);

/**
 * Adds what was sent to the month's count, and the first time it passes half, then 80%, of the
 * allowance writes to the admins: past it, a free host without a card on file stops the server
 * until the next month. Each mark is told once; a message that couldn't be sent is tried again.
 */
export async function countTraffic(db: Db, mailer: Mailer, bytes: number, limitGb: number, now = new Date()): Promise<number> {
    const month = now.toISOString().slice(0, 7);
    const traffic = trafficCollection(db);
    const doc = await traffic.findOneAndUpdate({ _id: month }, { $inc: { sent: bytes } }, { upsert: true, returnDocument: 'after' });
    const sent = doc?.sent ?? bytes;
    const mark = MARKS.find((m) => sent >= (limitGb * GB * m) / 100);
    if (!mark) return sent;
    // (80% tells of 50% too. Claimed before it's sent, so two servers during a deploy don't both write.)
    const passed = MARKS.filter((m) => m <= mark);
    const claimed = await traffic.updateOne({ _id: month, told: { $ne: mark } }, { $addToSet: { told: { $each: passed } } });
    if (!claimed.modifiedCount) return sent;
    const admins = await db.collection<UserDoc>('users').find({ role: 'admin', emailVerified: true }, { projection: { email: 1 } }).toArray();
    try {
        for (const { email } of admins) {
            await mailer.send({
                to: email,
                subject: `YGO Progression Road: ${mark}% of this month's server traffic is used`,
                text: `The server has sent about ${(sent / GB).toFixed(1)} GB of the ${limitGb} GB its free plan allows in ${month}.\n\nPast that, without a payment card at the host, the server stops until next month. The exact figure is on the host's billing page.`,
            });
        }
    } catch (err) {
        await traffic.updateOne({ _id: month }, { $pull: { told: mark } });
        throw err;
    }
    return sent;
}

/** Counts the server's traffic every few minutes, and once more as it stops. */
export async function watchTraffic(app: FastifyInstance, mailer: Mailer, limitGb: number): Promise<void> {
    let last = await readSent();
    if (last === null) {
        app.log.warn('traffic is not counted: this machine does not say what it sends');
        return;
    }
    const count = async () => {
        const now = await readSent();
        if (now === null || last === null || now <= last) return;
        const bytes = now - last;
        last = now;
        const month = await countTraffic(app.db, mailer, bytes, limitGb);
        app.log.info({ bytes, month }, 'traffic counted');
    };
    const timer = setInterval(() => app.runInBackground(count), EVERY_MS);
    timer.unref();
    app.addHook('onClose', async () => {
        clearInterval(timer);
        await count().catch((err: unknown) => app.log.error({ err }, 'traffic not counted'));
    });
    app.log.info({ limitGb }, 'traffic is counted');
}
