import { ObjectId, type ClientSession, type Db, type Document, type Filter, type MongoClient } from 'mongodb';
import type { Collection, RewardEntry, SeriesRules } from '@ygo/shared';
import type { Mind } from '@ygo/duel/deck/mind';

/*
 * A series is one run through the timeline: solo, or two rivals who share the
 * set progression and banlist. Each member's own state (collection,
 * decks, reward ledger) is a separate `seriesPlayers` document, so a player's
 * pack save never has to rewrite the rival's data.
 */

export interface MatchEntry {
    setIndex: number;
    setName: string;
    /** Null on the side of a solo match the player's offline opponent took. */
    winnerId: ObjectId | null;
    loserId: ObjectId | null;
    at: Date;
}

export interface SeriesDoc {
    _id: ObjectId;
    name: string;
    mode: 'solo' | 'duo';
    ownerId: ObjectId;
    memberIds: ObjectId[];
    status: 'active' | 'awaiting_rival' | 'paused';
    /** A solo run against a bot: which duelist, and the id its own player record is kept under (no user's). */
    /** `shadow`: the rival cheats, each in their own way (@ygo/duel/shadow, game/rival.ts); the player is never told when. */
    rival?: { id: ObjectId; duelist: string; shadow?: true };
    rules: SeriesRules;
    currentSetIndex: number;
    /**
     * The name of the set at `currentSetIndex`. The name is the truth: if a
     * card re-sync shifts the timeline, the index is repaired from it on read.
     */
    currentSetName: string;
    /** The series-wide banlist (ban/unban rewards). */
    bannedCardIds: number[];
    matchHistory: MatchEntry[];
    /** Moved in from a guest save in the browser. */
    legacy?: boolean;
    /** That guest save's id, so it's only ever moved in once. */
    legacySaveId?: string;
    /** Bumped by every multi-document change, for optimistic concurrency. */
    version: number;
    createdAt: Date;
    updatedAt: Date;
}

export interface SavedDeckDoc {
    id: string;
    name: string;
    mainDeck: number[];
    extraDeck: number[];
    sideDeck: number[];
    createdAt: Date;
}

export interface SeriesPlayerDoc {
    _id: ObjectId;
    seriesId: ObjectId;
    userId: ObjectId;
    collection: Collection;
    savedDecks: SavedDeckDoc[];
    rewards: RewardEntry[];
    /** The one-time collection YDK import has been used. */
    ydkImportUsed: boolean;
    /** Card ids the player marked to look at later (missing on players from before marks). */
    marks?: number[];
    /** The bot rival's: its decks, how they've done, what it has seen of the player (game/rival.ts), and what that was made up from. */
    mind?: Mind;
    mindBasis?: string | null;
    /** Kaiba's in a shadow match: how many matches he has been shopping after. */
    shopped?: number;
    /** Took a free seat in a run already under way: they may import a collection once, wherever the run started. */
    joinedLate?: boolean;
    createdAt: Date;
}

/** A player may run at most this many series at once; stops runaway creation. */
export const MAX_SERIES_PER_USER = 50;

export const seriesCollection = (db: Db) => db.collection<SeriesDoc>('series');
export const seriesPlayersCollection = (db: Db) => db.collection<SeriesPlayerDoc>('seriesPlayers');

export async function ensureSeriesIndexes(db: Db): Promise<void> {
    await seriesCollection(db).createIndex({ memberIds: 1, updatedAt: -1 });
    await seriesCollection(db).createIndex(
        { ownerId: 1, legacySaveId: 1 },
        { unique: true, partialFilterExpression: { legacySaveId: { $exists: true } } },
    );
    await seriesPlayersCollection(db).createIndex({ seriesId: 1, userId: 1 }, { unique: true });
}

export class TooManySeriesError extends Error {}

export function blankPlayer(seriesId: ObjectId, userId: ObjectId): SeriesPlayerDoc {
    return { _id: new ObjectId(), seriesId, userId, collection: {}, savedDecks: [], rewards: [], ydkImportUsed: false, marks: [], createdAt: new Date() };
}

/** Throws TooManySeriesError if `userId` already plays the most series allowed. */
export async function checkSeriesCap(db: Db, userId: ObjectId, session: ClientSession): Promise<void> {
    const count = await seriesCollection(db).countDocuments({ memberIds: userId }, { session });
    if (count >= MAX_SERIES_PER_USER) throw new TooManySeriesError();
}

/**
 * Creates a series with its owner as the first player, atomically. A duo series
 * waits for its rival. Rules must already be validated.
 */
export async function createSeries(
    mongo: MongoClient,
    db: Db,
    input: { ownerId: ObjectId; name: string; mode: SeriesDoc['mode']; rules: SeriesRules; startSetName: string; rival?: string; shadow?: boolean },
): Promise<{ series: SeriesDoc; player: SeriesPlayerDoc }> {
    const now = new Date();
    const series: SeriesDoc = {
        _id: new ObjectId(),
        name: input.name,
        mode: input.mode,
        ownerId: input.ownerId,
        memberIds: [input.ownerId],
        status: input.mode === 'duo' ? 'awaiting_rival' : 'active',
        ...(input.rival ? { rival: { id: new ObjectId(), duelist: input.rival, ...(input.shadow ? { shadow: true as const } : {}) } } : {}),
        rules: input.rules,
        currentSetIndex: input.rules.startSetIndex,
        currentSetName: input.startSetName,
        bannedCardIds: [],
        matchHistory: [],
        version: 1,
        createdAt: now,
        updatedAt: now,
    };
    const player = blankPlayer(series._id, input.ownerId);

    const session = mongo.startSession();
    try {
        await session.withTransaction(async () => {
            await checkSeriesCap(db, input.ownerId, session);
            await seriesCollection(db).insertOne(series, { session });
            await seriesPlayersCollection(db).insertOne(player, { session });
            if (series.rival) await seriesPlayersCollection(db).insertOne(blankPlayer(series._id, series.rival.id), { session });
        });
    } finally {
        await session.endSession();
    }
    return { series, player };
}

/** Everything stored under a series. */
const SERIES_PARTS = ['seriesPlayers', 'packSessions', 'invites', 'matchReports'];

/** Ends the open duels matching `which`, with nothing booked. */
async function closeDuels(db: Db, which: Filter<Document>, session: ClientSession) {
    await db.collection('duels').updateMany(
        { ...which, status: { $in: ['waiting', 'pregame', 'active'] } },
        { $set: { status: 'cancelled', updatedAt: new Date() }, $unset: { openKey: '', callOffBy: '' } },
        { session },
    );
}

/** Removes a series with its players, openings, invites and reports. */
export async function deleteSeries(mongo: MongoClient, db: Db, seriesId: ObjectId): Promise<void> {
    const session = mongo.startSession();
    try {
        await session.withTransaction(async () => {
            await seriesCollection(db).deleteOne({ _id: seriesId }, { session });
            for (const part of SERIES_PARTS) await db.collection(part).deleteMany({ seriesId }, { session });
            // Its finished duels stay (they're the players' record against the bots); the open ones end with it.
            await closeDuels(db, { seriesId }, session);
        });
    } finally {
        await session.endSession();
    }
}

/**
 * A duo player walks away. Their cards and openings go with them, and the series pauses and
 * belongs to the rival, who can invite someone else; it's deleted once nobody is left in it.
 */
export async function leaveSeries(mongo: MongoClient, db: Db, seriesId: ObjectId, userId: ObjectId): Promise<'left' | 'deleted'> {
    const session = mongo.startSession();
    try {
        const remaining = await session.withTransaction(async () => {
            const before = await seriesCollection(db).findOne({ _id: seriesId, memberIds: userId }, { session });
            // (Already out, by a second tap: what's left isn't theirs to touch.)
            if (!before) return true;
            const rival = before.memberIds.find((id) => !id.equals(userId));
            await seriesCollection(db).updateOne(
                { _id: seriesId },
                { $pull: { memberIds: userId }, $set: { status: 'paused', ownerId: rival ?? before.ownerId, updatedAt: new Date() }, $inc: { version: 1 } },
                { session },
            );
            await seriesPlayersCollection(db).deleteOne({ seriesId, userId }, { session });
            await db.collection('packSessions').deleteMany({ seriesId, userId }, { session });
            // The rival has nobody left to play, and nobody could open the leaver's practice duels again.
            await closeDuels(db, { seriesId, $or: [{ kind: 'rival' }, { challengerId: userId }] }, session);
            await db.collection('matchReports').updateMany({ seriesId, status: 'pending' }, { $set: { status: 'rejected' } }, { session });
            return !!rival;
        });
        if (remaining) return 'left';
    } finally {
        await session.endSession();
    }
    await deleteSeries(mongo, db, seriesId);
    return 'deleted';
}

export function listSeriesFor(db: Db, userId: ObjectId): Promise<SeriesDoc[]> {
    return seriesCollection(db).find({ memberIds: userId }).sort({ updatedAt: -1 }).toArray();
}

export function findSeries(db: Db, id: ObjectId): Promise<SeriesDoc | null> {
    return seriesCollection(db).findOne({ _id: id });
}

export function findPlayer(db: Db, seriesId: ObjectId, userId: ObjectId): Promise<SeriesPlayerDoc | null> {
    return seriesPlayersCollection(db).findOne({ seriesId, userId });
}
