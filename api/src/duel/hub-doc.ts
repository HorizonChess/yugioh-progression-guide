// A duel as it is stored.
import { ObjectId, type Db } from 'mongodb';
import { type BotLevel, type DuelModeId, type MatchDeck, type RpsHand } from '@ygo/shared';
import { type DuelSetup, type Team } from '@ygo/duel/session';
import type { ShadowPower } from '@ygo/duel/shadow';

export type MatchGames = 1 | 3;

/** A player's place in a match: fixed for all its games (the team, who goes first, changes). */
export type Seat = 0 | 1;

export interface MatchInfo {
    /** The match's id: its first game's. */
    id: ObjectId;
    game: number;
    /** The most games it's played over: 3 (best of 3), or 1 (a single game, against the bot). Absent: 3. */
    games?: MatchGames;
    /** Games won, by seat. */
    wins: [number, number];
    /** The decks as registered for the match, by seat: side decking only moves cards within one. */
    registered: [MatchDeck, MatchDeck];
    /** The decks as last played, by seat: where the next side decking starts from. */
    current: [MatchDeck, MatchDeck];
    over?: boolean;
    /** The seat that won the match (null: drawn, or called off). */
    winner?: Seat | null;
    /** The cards each seat has shown its rival in the match's games so far: the bot side decks from them. */
    shown?: [number[], number[]];
}

export interface PreGame {
    /** Rock-paper-scissors, by seat: the hands thrown this round. */
    rps: [RpsHand | null, RpsHand | null];
    /** The hand both threw last round. */
    tied?: RpsHand;
    /** How many rounds of this game's rock-paper-scissors were ties. */
    ties?: number;
    /** The hands that decided it. */
    hands?: [RpsHand, RpsHand];
    /** The seat that chooses who goes first, and why it's theirs to choose. */
    chooser: Seat | null;
    why: 'rps' | 'lost' | 'coin';
    /** The chooser goes first (true) or second. */
    first: boolean | null;
    /** The decks handed in for this game, by seat. */
    decks: [MatchDeck | null, MatchDeck | null];
}

export interface DuelPlayer {
    userId: ObjectId | null;
    name: string;
    deckId: string | null;
    bot: boolean;
    /** The bot's: how well it plays (missing: normal). */
    level?: BotLevel;
    /** The bot as a duelist from the anime (shared/src/duel/duelists.ts), and the era of their deck. */
    duelist?: string;
    era?: string;
    /** A shadow match's bot rival: how they cheat in a duel (@ygo/duel/shadow). */
    shadow?: ShadowPower;
}

export interface DuelDoc {
    _id: ObjectId;
    /** Null for a guest's practice duel. */
    seriesId: ObjectId | null;
    setIndex: number;
    setName: string;
    kind: 'practice' | 'rival';
    /** A match against the bot rival of a solo run (kind `practice`: only its player sees it): booked on the run when it's over. */
    run?: true;
    /** `pregame`: a game of a match about to start. `cancelled`: both players agreed to call it off; nothing was recorded. */
    status: 'waiting' | 'pregame' | 'active' | 'finished' | 'declined' | 'cancelled';
    /** The match this duel is a game of. */
    match?: MatchInfo;
    pre?: PreGame;
    /** Once active: the seat of team 0 and of team 1. (Before that, `players` is in seat order.) */
    seats?: [Seat, Seat];
    /** The next game of the match, once this one is over. */
    next?: ObjectId;
    /** Game 1, once started: the rock-paper-scissors hands by team, and the team that won it. */
    rps?: { hands: [RpsHand, RpsHand]; winner: Team };
    /** The team that asked to call the duel off, while the other hasn't answered. */
    callOffBy?: Team;
    /** Set while the duel is open, so a series has one open rival duel (and a player one practice duel). */
    openKey?: string;
    /** By team: team 0 goes first. While waiting, only the challenger (team 0 for now) is known. */
    players: DuelPlayer[];
    /** Null for a guest's practice duel. */
    challengerId: ObjectId | null;
    /** A guest's duel: the hash of the token that opens it. */
    guestTokenHash?: string;
    /** A guest's duel: where it was started from (a hash of the address), to count how many one place has going. */
    guestKey?: string;
    /** A guest's duel is removed after this (a TTL index). */
    expiresAt?: Date;
    mode: DuelModeId;
    /** While waiting: the challenger's deck, until the rival accepts and the setup is made. */
    challengerDeck?: { main: number[]; extra: number[]; side?: number[] };
    setup: DuelSetup | null;
    /** The pinned engine data the duel was played with. */
    engineVersion: string;
    /** Every engine response in order (JSON, bigints kept). */
    answers: string[];
    winner: Team | null;
    reason: string | null;
    createdAt: Date;
    updatedAt: Date;
}

export const duelsCollection = (db: Db) => db.collection<DuelDoc>('duels');

export async function ensureDuelIndexes(db: Db): Promise<void> {
    await duelsCollection(db).createIndex({ openKey: 1 }, { unique: true, partialFilterExpression: { openKey: { $exists: true } } });
    await duelsCollection(db).createIndex({ seriesId: 1, createdAt: -1 });
    // A player's practice record (GET /duels/practice/record).
    await duelsCollection(db).createIndex({ challengerId: 1, kind: 1 });
    await duelsCollection(db).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    // The guest duels started from one place (see GUEST_OPEN_DUELS), and the games of one match.
    await duelsCollection(db).createIndex({ guestKey: 1, updatedAt: 1 }, { partialFilterExpression: { guestKey: { $exists: true } } });
    await duelsCollection(db).createIndex({ 'match.id': 1 }, { partialFilterExpression: { 'match.id': { $exists: true } } });
}
