import type { Db, MongoClient, ObjectId } from 'mongodb';
import { usersCollection, type UserDoc } from '../auth/users';
import { duelsCollection, type DuelDoc } from '../duel/hub';
import { avatarsCollection } from '../routes/profile';
import { bugReports, forgetReports } from './bug-reports';
import { invitesCollection } from './invites';
import { matchReports } from './matches';
import { notificationsCollection } from './notifications';
import { packSessions } from './packs';
import { pushSubscriptions } from './push';
import { seriesCollection, seriesPlayersCollection, type SeriesDoc } from './series';

/*
 * A player's say over what's kept about them: a copy of all of it (the export), and the end of
 * the account with everything in it (the deletion). Both walk every collection that holds a
 * user's id, so a new collection that does belongs in both.
 */

/** Sign-in sessions and emailed link tokens (auth/sessions.ts, auth/tokens.ts keep these to themselves). */
const SESSIONS = 'sessions';
const AUTH_TOKENS = 'authTokens';
/** Everything stored under a series (as `deleteSeries` has it), and what it leaves out: its duels and what players were told of it. */
const SERIES_PARTS = ['seriesPlayers', 'packSessions', 'invites', 'matchReports', 'duels', 'notifications'];

/** The name left where a deleted account's name has to stay for the other player's record. */
export const FORMER_DUELIST = 'Former duelist';

const iso = (d: Date | undefined | null) => (d ? d.toISOString() : null);
const hex = (id: ObjectId | undefined | null) => (id ? id.toHexString() : null);

/** A push address's host only: the rest of it is the device's secret. */
function hostOf(endpoint: string): string {
    try {
        return new URL(endpoint).host;
    } catch {
        return 'unknown';
    }
}

/** The duels `userId` sat in, or opened. */
const duelsOf = (userId: ObjectId) => ({ $or: [{ 'players.userId': userId }, { challengerId: userId }] });

/**
 * Everything held about `user`, as plain JSON. Never the password hash, the session or link
 * tokens (only when they were made), or a push address beyond its host. Other players appear
 * by their id alone.
 */
export async function exportAccount(db: Db, user: UserDoc) {
    const userId = user._id;
    const me = (id: ObjectId | null | undefined) => Boolean(id?.equals(userId));
    const [avatar, sessions, series, players, openings, reports, invites, notifications, devices, duels, bugs] = await Promise.all([
        avatarsCollection(db).findOne({ _id: userId }),
        db.collection(SESSIONS).find({ userId }, { projection: { _id: 0, createdAt: 1, lastSeenAt: 1, expiresAt: 1 } }).toArray(),
        seriesCollection(db).find({ memberIds: userId }).toArray(),
        seriesPlayersCollection(db).find({ userId }).toArray(),
        packSessions(db).find({ userId }).toArray(),
        matchReports(db).find({ $or: [{ reporterId: userId }, { winnerId: userId }, { loserId: userId }] }).toArray(),
        invitesCollection(db).find({ $or: [{ fromUserId: userId }, { toUserId: userId }] }).toArray(),
        notificationsCollection(db).find({ userId }).sort({ createdAt: -1 }).toArray(),
        pushSubscriptions(db).find({ userId }).toArray(),
        // A duel's full record (every move) can run to megabytes: the summary is what's about the player.
        duelsCollection(db).find(duelsOf(userId), { projection: { answers: 0, setup: 0, match: 0, pre: 0, challengerDeck: 0 } }).sort({ createdAt: -1 }).toArray(),
        bugReports(db).find({ userId }, { projection: { duel: 0 } }).sort({ createdAt: -1 }).toArray(),
    ]);
    const playerOf = new Map(players.map((p) => [p.seriesId.toHexString(), p]));

    return {
        exportedAt: new Date().toISOString(),
        account: {
            id: userId.toHexString(),
            email: user.email,
            emailVerified: user.emailVerified,
            duelistName: user.duelistName,
            role: user.role,
            createdAt: iso(user.createdAt),
            hasPassword: Boolean(user.passwordHash),
            googleAccountId: user.googleSub ?? null,
            photo: avatar ? `data:${avatar.type};base64,${Buffer.from(avatar.data.buffer).toString('base64')}` : null,
            photoSetAt: user.avatarAt ? new Date(user.avatarAt).toISOString() : null,
        },
        signIns: sessions.map((s) => ({ createdAt: iso(s.createdAt as Date), lastSeenAt: iso(s.lastSeenAt as Date), expiresAt: iso(s.expiresAt as Date) })),
        series: series.map((s) => {
            const player = playerOf.get(s._id.toHexString());
            return {
                id: s._id.toHexString(),
                name: s.name,
                mode: s.mode,
                status: s.status,
                youOwnIt: me(s.ownerId),
                otherMemberIds: s.memberIds.filter((id) => !me(id)).map((id) => id.toHexString()),
                rules: s.rules,
                currentSetIndex: s.currentSetIndex,
                currentSetName: s.currentSetName,
                bannedCardIds: s.bannedCardIds,
                matches: s.matchHistory.map((m) => ({ setIndex: m.setIndex, setName: m.setName, youWon: me(m.winnerId), at: iso(m.at) })),
                createdAt: iso(s.createdAt),
                updatedAt: iso(s.updatedAt),
                yours: player
                    ? {
                          collection: player.collection,
                          decks: player.savedDecks.map((d) => ({ ...d, createdAt: iso(d.createdAt) })),
                          rewards: player.rewards,
                          ydkImportUsed: player.ydkImportUsed,
                          marks: player.marks ?? [],
                          joinedAt: iso(player.createdAt),
                      }
                    : null,
                packOpenings: openings
                    .filter((o) => o.seriesId.equals(s._id))
                    .map((o) => ({ setIndex: o.setIndex, setName: o.setName, source: o.source, stage: o.stage, packs: o.packs, openedAt: iso(o.createdAt) })),
                matchReports: reports
                    .filter((r) => r.seriesId.equals(s._id))
                    .map((r) => ({ setName: r.setName, reportedByYou: me(r.reporterId), youWon: me(r.winnerId), status: r.status, createdAt: iso(r.createdAt), resolvedAt: iso(r.resolvedAt) })),
            };
        }),
        invites: invites.map((i) => ({
            seriesId: i.seriesId.toHexString(),
            sentByYou: me(i.fromUserId),
            kind: i.toUserId ? 'by name' : 'by link',
            status: i.status,
            createdAt: iso(i.createdAt),
            expiresAt: iso(i.expiresAt),
        })),
        notifications: notifications.map((n) => ({ type: n.type, seriesId: n.seriesId.toHexString(), details: n.payload, read: n.readAt !== null, createdAt: iso(n.createdAt) })),
        pushDevices: devices.map((d) => ({ pushService: hostOf(d.endpoint), browser: d.userAgent ?? null, createdAt: iso(d.createdAt) })),
        bugReports: bugs.map((b) => ({ text: b.text, sentWithIt: b.context, withPicture: b.hasPicture, createdAt: iso(b.createdAt) })),
        duels: duels.map((d) => {
            const mine = d.players.findIndex((p) => me(p.userId));
            const rival = d.players.find((_, i) => i !== mine);
            return {
                id: d._id.toHexString(),
                seriesId: hex(d.seriesId),
                setName: d.setName,
                kind: d.kind,
                status: d.status,
                against: rival ? { name: rival.name, bot: rival.bot } : null,
                result: d.status !== 'finished' || d.winner === null ? null : d.winner === mine ? 'won' : 'lost',
                reason: d.reason,
                createdAt: iso(d.createdAt),
                updatedAt: iso(d.updatedAt),
            };
        }),
    };
}

/** A duel still open (waiting, about to start or being played): it can't go on without one of its players. */
const OPEN: ReadonlySet<DuelDoc['status']> = new Set(['waiting', 'pregame', 'active']);

/**
 * Deletes `user` and everything of theirs, all or nothing.
 *
 * A series only they were in goes whole. Its finished duels stay, as every finished duel of
 * theirs does: cut loose from the series and from them (no id, no name: the decks and the moves
 * are what the bots learn from). Unfinished ones go. A series shared with a rival stays for
 * the rival, as when a player leaves one (`leaveSeries`): the leaver's cards, decks, rewards and
 * openings go, the series pauses, and it passes to the rival if the leaver owned it. Its match
 * history keeps the results but not who the leaver was. A duel played against the rival stays on
 * the rival's record under "Former duelist" (an unfinished one is called off).
 *
 * Returns the series left to a rival, as they stood before, so the rival can be told.
 */
export async function deleteAccount(mongo: MongoClient, db: Db, user: UserDoc): Promise<{ left: SeriesDoc[]; closed: ObjectId[] }> {
    const userId = user._id;
    const session = mongo.startSession();
    try {
        return await session.withTransaction(async () => {
            const opts = { session };
            const mine = await seriesCollection(db).find({ memberIds: userId }, opts).toArray();
            const alone = mine.filter((s) => s.memberIds.every((id) => id.equals(userId)));
            const shared = mine.filter((s) => !alone.includes(s));
            const aloneIds = alone.map((s) => s._id);
            const now = new Date();

            if (aloneIds.length) {
                const inThem = { seriesId: { $in: aloneIds } };
                // (Finished duels are kept, without the series: see below for what else is cut from them.)
                await duelsCollection(db).updateMany({ ...inThem, status: 'finished' }, { $set: { seriesId: null } }, opts);
                await seriesCollection(db).deleteMany({ _id: { $in: aloneIds } }, opts);
                for (const part of SERIES_PARTS) await db.collection(part).deleteMany(inThem, opts);
            }

            for (const s of shared) {
                const rival = s.memberIds.find((id) => !id.equals(userId))!;
                await seriesCollection(db).updateOne(
                    { _id: s._id },
                    {
                        $pull: { memberIds: userId },
                        $set: {
                            status: 'paused',
                            ownerId: s.ownerId.equals(userId) ? rival : s.ownerId,
                            // Who won each set stays true for the rival; a null side is "not a player here" (as solo's opponent).
                            matchHistory: s.matchHistory.map((m) => ({ ...m, winnerId: m.winnerId?.equals(userId) ? null : m.winnerId, loserId: m.loserId?.equals(userId) ? null : m.loserId })),
                            updatedAt: now,
                        },
                        $inc: { version: 1 },
                    },
                    opts,
                );
            }

            // Duels: an unfinished one of theirs alone (practice, an unanswered challenge) goes. A finished
            // one stays without them, and so does one a rival sat in, for the rival.
            const duels = await duelsCollection(db)
                .find(duelsOf(userId), { session, projection: { players: 1, challengerId: 1, status: 1, reason: 1, match: 1, 'setup.names': 1 } })
                .toArray();
            for (const duel of duels) {
                const seat = duel.players.findIndex((p) => p.userId?.equals(userId));
                const rivalSat = duel.players.some((p) => p.userId && !p.userId.equals(userId));
                if (!rivalSat && duel.status !== 'finished') {
                    await duelsCollection(db).deleteOne({ _id: duel._id }, opts);
                    continue;
                }
                const set: Record<string, unknown> = { updatedAt: now };
                if (!rivalSat) set.seriesId = null; // no one's any more: not a series' either
                if (seat >= 0) {
                    set[`players.${seat}.userId`] = null;
                    set[`players.${seat}.name`] = FORMER_DUELIST;
                    set[`players.${seat}.deckId`] = null;
                }
                // The names the game was played under (they're shown when it's looked at again).
                duel.setup?.names?.forEach((name, i) => {
                    if (name === user.duelistName) set[`setup.names.${i}`] = FORMER_DUELIST;
                });
                if (duel.challengerId?.equals(userId)) set.challengerId = null;
                if (duel.reason?.includes(user.duelistName)) set.reason = duel.reason.replaceAll(user.duelistName, FORMER_DUELIST);
                if (OPEN.has(duel.status)) {
                    Object.assign(set, { status: 'cancelled', winner: null, reason: 'The other duelist deleted their account' });
                    if (duel.match) set.match = { ...duel.match, over: true, winner: null };
                }
                await duelsCollection(db).updateOne({ _id: duel._id }, { $set: set, ...(OPEN.has(duel.status) ? { $unset: { openKey: '', pre: '', callOffBy: '', challengerDeck: '' } } : {}) }, opts);
            }

            const sharedIds = shared.map((s) => s._id);
            await seriesPlayersCollection(db).deleteMany({ userId }, opts);
            await packSessions(db).deleteMany({ userId }, opts);
            await matchReports(db).deleteMany({ $or: [{ reporterId: userId }, { winnerId: userId }, { loserId: userId }] }, opts);
            await invitesCollection(db).deleteMany({ $or: [{ fromUserId: userId }, { toUserId: userId }] }, opts);
            // What they were told, and what a rival was told about them (it carries their name).
            await notificationsCollection(db).deleteMany({ $or: [{ userId }, { seriesId: { $in: sharedIds }, 'payload.from': user.duelistName }] }, opts);
            await pushSubscriptions(db).deleteMany({ userId }, opts);
            await avatarsCollection(db).deleteOne({ _id: userId }, opts);
            await forgetReports(db, userId, opts);
            await db.collection(AUTH_TOKENS).deleteMany({ userId }, opts);
            await db.collection(SESSIONS).deleteMany({ userId }, opts);
            await usersCollection(db).deleteOne({ _id: userId }, opts);
            return { left: shared, closed: duels.filter((d) => OPEN.has(d.status)).map((d) => d._id) };
        });
    } finally {
        await session.endSession();
    }
}
