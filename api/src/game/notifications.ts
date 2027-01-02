import { ObjectId, type Db } from 'mongodb';
import type { WebSocket } from 'ws';
import { describeNotification, notificationTitle, type NotificationPayload, type NotificationType } from '@ygo/shared';
import { WS_TRY_AGAIN_LATER, messageBudget } from '../ws-limits';
import type { Pusher } from './push';

/*
 * What happened to a player while they weren't looking: an invite, a rival's
 * match report, a snatched card. Stored, so it waits for their next visit,
 * pushed at once to any tab they have open, and sent as a push notification to
 * the devices they switched those on for.
 */

export type { NotificationPayload, NotificationType } from '@ygo/shared';

export interface NotificationDoc {
    _id: ObjectId;
    userId: ObjectId;
    type: NotificationType;
    seriesId: ObjectId;
    payload: NotificationPayload;
    readAt: Date | null;
    createdAt: Date;
}

const KEEP_DAYS = 60;
const PING_MS = 30_000;
/** Live sockets one player has open at once (tabs, a phone and a computer). */
export const NOTIFICATION_SOCKETS_PER_USER = 6;
/** The page never says anything on this socket: more than a stray message or two is a flood. */
const LISTENER_MESSAGES = { burst: 10, perSecond: 1 };

export const notificationsCollection = (db: Db) => db.collection<NotificationDoc>('notifications');

export async function ensureNotificationIndexes(db: Db): Promise<void> {
    await notificationsCollection(db).createIndex({ userId: 1, createdAt: -1 });
    await notificationsCollection(db).createIndex({ createdAt: 1 }, { expireAfterSeconds: KEEP_DAYS * 86_400 });
}

export function publicNotification(n: NotificationDoc) {
    return {
        id: n._id.toHexString(),
        type: n.type,
        seriesId: n.seriesId.toHexString(),
        payload: n.payload,
        read: n.readAt !== null,
        createdAt: n.createdAt.toISOString(),
    };
}

export interface Notifier {
    send(userId: ObjectId, type: NotificationType, seriesId: ObjectId, payload: NotificationPayload): Promise<void>;
    /** Pushes the user's new notifications down `socket` until it closes. */
    listen(userId: ObjectId, socket: WebSocket): void;
    /** How many sockets the user has listening (at most NOTIFICATION_SOCKETS_PER_USER). */
    listening(userId: ObjectId): number;
}

/**
 * The push for a notification. A tap opens the game on it (as a tap in the bell does). A rival's
 * moves in one duel share a tag, so the newest replaces the last instead of piling up.
 */
export function pushOf(doc: NotificationDoc) {
    const duelId = typeof doc.payload.duelId === 'string' ? doc.payload.duelId : null;
    return {
        id: doc._id.toHexString(),
        title: notificationTitle(doc.type),
        body: describeNotification(doc),
        tag: duelId ? `duel:${duelId}` : `${doc.type}:${doc._id.toHexString()}`,
        // Relative to the app's own address (the service worker resolves it).
        url: `?notification=${doc._id.toHexString()}`,
    };
}

/** What one player can set off again and again: asking and taking back, challenging and withdrawing. */
const REPEATABLE: readonly NotificationType[] = ['duel-challenge', 'duel-call-off', 'report', 'report-rejected'];
/** Said again this soon, before it was read, it takes the last one's place in silence. */
const REPEAT_MS = 10 * 60_000;
/** How often one duelist may invite another by name in a day. */
const INVITES_A_DAY = 3;

/** Whether `from` has invited `userId` by name as often as a day allows. */
export async function invitedOften(db: Db, from: string, userId: ObjectId): Promise<boolean> {
    const since = new Date(Date.now() - 86_400_000);
    return (await notificationsCollection(db).countDocuments({ userId, type: 'invite', 'payload.from': from, createdAt: { $gt: since } }, { limit: INVITES_A_DAY })) >= INVITES_A_DAY;
}

export function createNotifier(db: Db, pusher?: Pusher): Notifier {
    const sockets = new Map<string, Set<WebSocket>>();
    const tell = (userId: ObjectId, doc: NotificationDoc) => {
        const message = JSON.stringify({ notification: publicNotification(doc) });
        for (const socket of sockets.get(userId.toHexString()) ?? []) socket.send(message);
    };
    return {
        async send(userId, type, seriesId, payload) {
            if (REPEATABLE.includes(type)) {
                const again = await notificationsCollection(db).findOneAndUpdate(
                    { userId, type, seriesId, 'payload.from': payload.from, readAt: null, createdAt: { $gt: new Date(Date.now() - REPEAT_MS) } },
                    { $set: { payload } },
                    { returnDocument: 'after', sort: { createdAt: -1 } },
                );
                if (again) return tell(userId, again);
            }
            const doc: NotificationDoc = { _id: new ObjectId(), userId, type, seriesId, payload, readAt: null, createdAt: new Date() };
            await notificationsCollection(db).insertOne(doc);
            tell(userId, doc);
            await pusher?.send(userId, pushOf(doc));
        },
        listening: (userId) => sockets.get(userId.toHexString())?.size ?? 0,
        listen(userId, socket) {
            const key = userId.toHexString();
            const open = sockets.get(key) ?? new Set();
            // (The route turns these away before the socket opens; this is for the ones that raced it.)
            if (open.size >= NOTIFICATION_SOCKETS_PER_USER) return socket.close(WS_TRY_AGAIN_LATER, 'Too many connections');
            sockets.set(key, open.add(socket));
            const withinBudget = messageBudget(socket, LISTENER_MESSAGES);
            socket.on('message', () => void withinBudget());
            // Proxies drop quiet connections; a ping keeps this one alive.
            const ping = setInterval(() => socket.ping(), PING_MS);
            socket.on('close', () => {
                clearInterval(ping);
                open.delete(socket);
                if (!open.size && sockets.get(key) === open) sockets.delete(key);
            });
        },
    };
}
