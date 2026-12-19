import { createHash } from 'node:crypto';
import { MongoServerError, type Db, type ObjectId } from 'mongodb';

/*
 * Two brakes that a per-address rate limit can't give, because the one abusing them can come from
 * many addresses: how much email one mailbox is sent, and how many wrong passwords one account is
 * tried with. Both are counted in Mongo (so a restart or a second server doesn't reset them) and
 * forgotten by themselves (TTL indexes). Mailboxes and sign-in names are kept as hashes only.
 */

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
/** The first write for a key can race another: the loser sees a duplicate key. */
const raced = (error: unknown) => error instanceof MongoServerError && error.code === 11000;

// ---- email ------------------------------------------------------------------------------------

export interface MailLimits {
    /** The least time between two messages to one address. */
    cooldownMs: number;
    /** The most messages to one address in a day. */
    perDay: number;
}

interface MailSendsDoc {
    /** sha256 of the address, lowercased. */
    _id: string;
    /** When each message of the last day was sent. */
    times: Date[];
    allowed?: boolean;
    expiresAt: Date;
}

const DAY_MS = 24 * 60 * 60_000;
const mailSends = (db: Db) => db.collection<MailSendsDoc>('mailSends');

/**
 * Asks to send one more message to `email`, and counts it if it may go: false while the last one
 * is too recent, or the day's share is used up. Every kind of message to the address shares the
 * count (confirming it, resetting a password), so no mix of forms gets more through.
 */
export async function mayMail(db: Db, email: string, { cooldownMs, perDay }: MailLimits, now = new Date()): Promise<boolean> {
    const recent = { $filter: { input: { $ifNull: ['$times', []] }, cond: { $gt: ['$$this', new Date(now.getTime() - DAY_MS)] } } };
    const ask = () => mailSends(db).findOneAndUpdate(
        { _id: hash(email.trim().toLowerCase()) },
        // One step, so two requests at once can't both be the one that's let through.
        [
            { $set: { times: recent } },
            { $set: { allowed: { $and: [{ $lt: [{ $size: '$times' }, perDay] }, { $not: [{ $gt: [{ $max: '$times' }, new Date(now.getTime() - cooldownMs)] }] }] } } },
            { $set: { times: { $cond: ['$allowed', { $concatArrays: ['$times', [now]] }, '$times'] }, expiresAt: { $cond: ['$allowed', new Date(now.getTime() + DAY_MS), { $ifNull: ['$expiresAt', new Date(now.getTime() + DAY_MS)] }] } } },
        ],
        { upsert: true, returnDocument: 'after' },
    );
    try {
        return !!(await ask())?.allowed;
    } catch (error) {
        if (!raced(error)) throw error;
        return !!(await ask())?.allowed;
    }
}

// ---- sign-in ----------------------------------------------------------------------------------

/** This many wrong passwords for one account within the window, and sign-in to it is refused until the window has passed. */
export const LOGIN_FAILURES = 10;
export const LOGIN_WINDOW_MS = 15 * 60_000;

interface LoginFailuresDoc {
    /** `u:<user id>` for an account; `i:<sha256 of what was typed>` when there's no such account. */
    _id: string;
    /** When each wrong password of the last window was tried. */
    times: Date[];
    /** Sign-in is refused until then. */
    lockedUntil?: Date | null;
    expiresAt: Date;
}

const loginFailures = (db: Db) => db.collection<LoginFailuresDoc>('loginFailures');

/**
 * What wrong passwords are counted under: the account, however it was named (its email or its
 * duelist name), or, when no account has that name, the name itself. Names that don't exist are
 * counted and refused just the same, so being refused says nothing about whether one does.
 */
export const loginKey = (userId: ObjectId | null | undefined, identifier: string) =>
    userId ? `u:${userId.toHexString()}` : `i:${hash(identifier.trim().toLowerCase())}`;

/** Whether sign-in under `key` is refused right now. */
export async function loginLocked(db: Db, key: string, now = new Date()): Promise<boolean> {
    const doc = await loginFailures(db).findOne({ _id: key }, { projection: { lockedUntil: 1 } });
    return !!doc?.lockedUntil && doc.lockedUntil > now;
}

/**
 * Counts a wrong password. The one that fills the window starts the refusal, which lasts one
 * window from then and no longer: attempts made while it's refused are turned away before this
 * is reached, so they can't stretch it.
 */
export async function noteLoginFailure(db: Db, key: string, now = new Date()): Promise<void> {
    const until = new Date(now.getTime() + LOGIN_WINDOW_MS);
    const recent = { $filter: { input: { $ifNull: ['$times', []] }, cond: { $gt: ['$$this', new Date(now.getTime() - LOGIN_WINDOW_MS)] } } };
    const note = () => loginFailures(db).updateOne(
        { _id: key },
        [
            { $set: { times: { $concatArrays: [recent, [now]] }, expiresAt: until } },
            { $set: { lockedUntil: { $cond: [{ $gte: [{ $size: '$times' }, LOGIN_FAILURES] }, until, null] } } },
        ],
        { upsert: true },
    );
    try {
        await note();
    } catch (error) {
        if (!raced(error)) throw error;
        await note();
    }
}

/** The right password (or a password set anew from an emailed link) wipes the count. */
export async function clearLoginFailures(db: Db, key: string): Promise<void> {
    await loginFailures(db).deleteOne({ _id: key });
}

export async function ensureThrottleIndexes(db: Db): Promise<void> {
    await mailSends(db).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await loginFailures(db).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
}
