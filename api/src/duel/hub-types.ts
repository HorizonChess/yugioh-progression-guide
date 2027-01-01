// What the duel hub offers the rest of the server.
import { ObjectId } from 'mongodb';
import type { WebSocket } from 'ws';
import { type BotLevel, type DeviceAnswers, type DuelMatchView, type DuelOnDevice, type DuelPregameView, type DuelServerMessage, type MatchDeck, type PregameAction } from '@ygo/shared';
import { type Team } from '@ygo/duel/session';
import { DuelDoc, MatchGames, Seat } from './hub-doc';

export type Deck = MatchDeck;
export type Opponent = 'bot' | 'solo';
/** Practice against a duelist from the anime: who, and the era of their deck (their first if missing). */
export interface PracticeDuelist { id: string; era?: string }

export type DuelProblem = 'no-set' | 'no-deck' | 'deck-illegal' | 'unknown-card' | 'busy' | 'finished' | 'no-rival' | 'not-yours' | 'not-waiting' | 'not-now' | 'bad-side' | 'too-many' | 'too-long' | 'not-saved' | 'rival-not-saved' | 'report-pending' | 'rival-not-ready';

export interface DuelHub {
    /** Takes away the series' challenge to the rival, if it's for a set the series has moved past. */
    closeStale(seriesId: ObjectId): Promise<void>;
    /** These duels were closed in storage (an account was deleted): they leave memory, and pages still on them are told it's over. */
    closed(ids: ObjectId[]): Promise<void>;
    /** Whether the two players of a series are in the middle of a match. */
    inMatch(seriesId: ObjectId): Promise<boolean>;
    /** Starts a practice duel or challenges the rival. */
    create(input: { seriesId: ObjectId; userId: ObjectId; name: string; deck: Deck; deckId: string; /** `run`: the bot rival of a solo run, for the run. */ against: Opponent | 'rival' | 'run'; level?: BotLevel; duelist?: PracticeDuelist; games?: MatchGames }): Promise<DuelDoc | DuelProblem>;
    /** A guest's practice duel at a set of the timeline, opened later with the returned token. `from`: the address asking. */
    createGuest(input: { deck: Deck; setName: string; against: Opponent; level?: BotLevel; duelist?: PracticeDuelist; games?: MatchGames; from?: string }): Promise<{ duel: DuelDoc; token: string } | DuelProblem>;
    accept(input: { duel: DuelDoc; userId: ObjectId; name: string; deck: Deck; deckId: string }): Promise<DuelDoc | DuelProblem>;
    /** Before a game: a hand thrown, who goes first chosen, or a side-decked deck handed in. */
    pregame(duel: DuelDoc, seat: Seat, action: PregameAction): Promise<DuelDoc | DuelProblem>;
    pregameView(duel: DuelDoc, seat: Seat): DuelPregameView;
    /** The match as a player of this duel sees it (their seat while it's a pregame, their team after). */
    matchView(duel: DuelDoc, team: Team): DuelMatchView | undefined;
    /** Gives the match up before a game starts. */
    forfeit(duel: DuelDoc, seat: Seat): Promise<void>;
    decline(duel: DuelDoc, userId: ObjectId): Promise<boolean>;
    find(id: ObjectId): Promise<DuelDoc | null>;
    teamOf(duel: DuelDoc, userId: ObjectId | null, guestToken?: string): Team | null;
    stateFor(duel: DuelDoc, team: Team): Promise<DuelServerMessage>;
    /** `wholeMatch`: the match is given up with the game (ending a practice match to start another). */
    concede(duel: DuelDoc, team: Team, wholeMatch?: boolean): Promise<void>;
    /** `after`: where the page was (its last cursor), so a reconnect is shown what it missed. */
    connect(duel: DuelDoc, team: Team, socket: WebSocket, after?: string): void;
    /** How many live sockets this player has on the duel (at most DUEL_SOCKETS_PER_PLAYER). */
    watching(duel: DuelDoc, team: Team): number;
    /**
     * Whether everything is decided: the duel is over and so is the match it's a game of. Until
     * then what it's stored with (both decks, the seed) is not for a player to see.
     */
    settled(duel: DuelDoc): Promise<boolean>;
    /** Rule check before a duel: are these all cards the engine knows? */
    unknownCards(codes: number[]): Promise<number[]>;
    /** A game played on the player's device: what their page needs to play it, or pick it up again. */
    onDevice(duel: DuelDoc, team: Team): Promise<DuelOnDevice>;
    /**
     * Keeps the answers of a game played on the device; at its end, books the result it's told
     * (the duel as it then stands, for the match's next step).
     */
    record(duel: DuelDoc, team: Team, input: DeviceAnswers): Promise<DuelDoc | DuelProblem>;
}
