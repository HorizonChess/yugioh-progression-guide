/*
 * What the API answers, as the tests read it: `res.json<SeriesReply>()`. The shapes come from the
 * server's own types wherever it has them, so a change there shows up here. What a route builds
 * inline, with no type of its own, is written out.
 */
import type { AppNotification, Collection, DuelMatchView, DuelOnDevice, DuelPregameView, DuelState, PublicUser, RewardEntry, RivalReward, SeriesRules, WheelPrize } from '@ygo/shared';
import type { CardCatalog } from '../src/cards/catalog';
import type { DuelDoc } from '../src/duel/hub';
import type { exportAccount } from '../src/game/account';
import type { publicReport } from '../src/game/matches';
import type { publicNotification, pushOf } from '../src/game/notifications';
import type { hydrate } from '../src/game/packs';
import type { DuelSummary } from '../src/routes/duels';
import type { PublicPlayer, PublicSeries } from '../src/routes/series';

/** A refusal. */
export interface ErrorReply {
    error: string;
    /** Which field a new account collided on. */
    field?: string;
    /** What was wrong with each field of the input. */
    issues?: { path: string; message: string }[];
}

// Accounts

/** Signing up or in, claiming a Google name, changing the photo. */
export interface UserReply {
    user: PublicUser;
}
/** `/api/auth/me`: a guest gets null. */
export interface MeReply {
    user: PublicUser | null;
}
export interface NameCheckReply {
    available: boolean;
    reason?: string;
}
export type ExportReply = Awaited<ReturnType<typeof exportAccount>>;

// Series

/** A new series. */
export interface NewSeriesReply {
    series: PublicSeries;
    me: PublicPlayer;
}
export type PublicReport = ReturnType<typeof publicReport>;
/** One series, as a member opens it. */
export interface SeriesReply {
    series: PublicSeries & { pendingReport: PublicReport | null; openingsSaved: string[] };
    me: PublicPlayer;
}
export interface SeriesListReply {
    series: PublicSeries[];
}
/** A guest save moved in. */
export interface ImportReply {
    series: PublicSeries;
    dropped: number;
}

// Invites

export interface Invite {
    from: string;
    series: { id: string; name: string; rules: SeriesRules; startSetName: string | null };
    expiresAt: string;
}
export interface InvitesReply {
    invites: (Invite & { id: string })[];
}
export interface InviteLinkReply {
    invite: Invite;
}
/** Inviting with no name: a link's code. */
export interface InviteCodeReply {
    code: string;
}
export interface InviteByNameReply {
    invite: { id: string; to: string };
}

// Matches and rewards

export interface ReportReply {
    report: PublicReport;
}
export interface RewardReply {
    reward: RewardEntry;
}
export interface PrizeReply {
    prize: WheelPrize;
}
export interface BinderReply {
    collection: Collection;
}
export interface RivalRewardsReply {
    rewards: RivalReward[];
}

// Packs and cards

export type PackSession = Awaited<ReturnType<typeof hydrate>>;
/** Opening or rerolling packs. */
export interface SessionReply {
    session: PackSession;
}
/** The opening to resume, or what a claim opened: there may be none. */
export interface ActiveSessionReply {
    session: PackSession | null;
}
export type CardSetsReply = Awaited<ReturnType<CardCatalog['sets']>>;
export interface CardsReply {
    data: Awaited<ReturnType<CardCatalog['cardsByIds']>>;
}

// Notifications

export interface NotificationsReply {
    notifications: ReturnType<typeof publicNotification>[];
    unread: number;
}
/** What the notifications socket sends. */
export interface NotificationMessage {
    notification: AppNotification;
}
/** What a push to a device says. */
export type PushMessage = ReturnType<typeof pushOf>;
export interface PushKeyReply {
    key: string;
}

// Duels

export interface DuelReply {
    duel: DuelSummary;
}
/** A guest's new duel, with the token that opens it. */
export interface GuestDuelReply {
    duel: DuelSummary;
    token: string;
}
/** `GET /api/duels/:duelId`: which of these it has depends on where the duel is. */
export interface DuelLookReply {
    duel: DuelSummary;
    state: DuelState | null;
    pregame?: DuelPregameView;
    match?: DuelMatchView;
    device?: DuelOnDevice;
    broken?: string;
}
/** A step before a game: still the pregame, or the game started on it. */
export interface PregameReply {
    duel: DuelSummary;
    pregame?: DuelPregameView;
    started?: { rps?: DuelMatchView['rps']; first: boolean };
}
/** A device game's answers kept. */
export interface AnswersReply {
    duel: DuelSummary;
    match?: DuelMatchView;
}
export type DuelRecordReply = Pick<DuelDoc, 'status' | 'setup' | 'answers'> & { id: string };
export interface OpenDuelsReply {
    duels: (DuelSummary & { deckId: string | null })[];
}
export interface PracticeRecordReply {
    record: Record<string, { won: number; lost: number; drawn: number }>;
    beaten: string[];
}
