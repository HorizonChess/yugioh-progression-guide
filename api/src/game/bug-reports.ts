import { Binary, ObjectId, type Db } from 'mongodb';
import type { DuelSetup } from '@ygo/duel/session';
import { duelsCollection } from '../duel/hub';

/** A problem a player told of (the scarab in the bar, or the duel's menu). Only admins read them. */
export interface BugReportDoc {
    _id: ObjectId;
    /** Null for a guest. */
    userId: ObjectId | null;
    /** The duelist's name as it was, or "Guest". */
    from: string;
    text: string;
    /** What was sent with it, as the form listed it. */
    context: BugContext;
    /** The duel it was sent from: enough to play it again, without the players' names. */
    duel: { id: string; engineVersion: string; setup: DuelSetup; answers: string[] } | null;
    hasPicture: boolean;
    done: boolean;
    createdAt: Date;
}
export interface BugContext { screen: string; size: string; device: string; version: string }

/** Kept apart, so listing the reports never carries the pictures. */
interface BugPictureDoc { _id: ObjectId; type: string; data: Binary; createdAt: Date }

const KEEP_DAYS = 180;
/** The most reports taken in a day, from everyone: the database is small. */
export const REPORTS_A_DAY = 150;

export const bugReports = (db: Db) => db.collection<BugReportDoc>('bugReports');
export const bugPictures = (db: Db) => db.collection<BugPictureDoc>('bugPictures');

export async function ensureBugReportIndexes(db: Db): Promise<void> {
    const keep = { expireAfterSeconds: KEEP_DAYS * 86_400 };
    await bugReports(db).createIndex({ createdAt: -1 }, keep);
    await bugReports(db).createIndex({ userId: 1 });
    await bugPictures(db).createIndex({ createdAt: 1 }, keep);
}

export const reportsToday = (db: Db) => bugReports(db).countDocuments({ createdAt: { $gt: new Date(Date.now() - 86_400_000) } }, { limit: REPORTS_A_DAY });

/** What a duel needs to be played again. Null if it's gone, or hasn't begun. */
export async function duelForReport(db: Db, duelId: string): Promise<BugReportDoc['duel']> {
    const duel = await duelsCollection(db).findOne({ _id: new ObjectId(duelId) }, { projection: { setup: 1, answers: 1, engineVersion: 1 } });
    if (!duel?.setup) return null;
    return { id: duelId, engineVersion: duel.engineVersion, setup: { ...duel.setup, names: ['Player 1', 'Player 2'] }, answers: duel.answers };
}

/** Everything `userId` reported, pictures too: part of deleting an account. */
export async function forgetReports(db: Db, userId: ObjectId, opts: object): Promise<void> {
    const mine = await bugReports(db).find({ userId }, { ...opts, projection: { _id: 1 } }).toArray();
    await bugPictures(db).deleteMany({ _id: { $in: mine.map((r) => r._id) } }, opts);
    await bugReports(db).deleteMany({ userId }, opts);
}
