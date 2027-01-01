// How much one player can have going, and a guest duel's token.
import { createHash } from 'node:crypto';

export const hashGuestToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const GUEST_DUEL_MS = 24 * 60 * 60_000;

/*
 * How much one player can have going, so duels can't be used to fill the database or the server's
 * memory. All far above what playing takes.
 */
/** Guest duels open at once from one address: starting another drops the one left alone the longest. */
export const GUEST_OPEN_DUELS = 5;
/** Guest duels started from one address in a day: past this, no more are started for now. */
export const GUEST_STORED_DUELS = 80;
/**
 * A guest's finished duel is kept for good (the bots learn from played games), if it is the size
 * of a played game: the longest of 40 measured games took 33 KB. Anything bigger goes after a day
 * like an unfinished one, so finishing duels can't be used to fill the database. A signed-in
 * player's practice game is held to the same.
 */
export const GUEST_KEPT_BYTES = 200_000;
/** Practice duels a signed-in player has open at once, over all their series (each series has one at most). */
export const USER_OPEN_PRACTICE = 10;
/** Practice games a signed-in player starts in a day (a best of 3 is up to three): past this, no more for now. */
export const USER_DAILY_PRACTICE = 150;
/** Live sockets one player has on one duel (tabs, a phone and a computer). */
export const DUEL_SOCKETS_PER_PLAYER = 4;
/**
 * A duel socket's messages. A player sends one per choice, and the next once the board has
 * answered. An answer the duel takes is a move played, and a game has only so many; what's held
 * to a budget is everything else: messages that make no sense, answers the duel refuses (not
 * your turn, the wrong question), and the ones that cost the server or the rival something
 * whether they come to anything or not (taking a move back rebuilds the duel; asking to call it
 * off rings the rival). And no socket has more than so many messages waiting their turn.
 */
export const DUEL_MESSAGES = { burst: 60, perSecond: 15 };
export const DUEL_MESSAGES_WAITING = 30;
export const OPEN = ['waiting', 'pregame', 'active'] as const;
