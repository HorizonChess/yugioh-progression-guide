// The match and pregame rules: seats, rock-paper-scissors, side decking. No storage and no sockets.
import { randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { type DuelMatchView, type DuelPregameView, type MatchDeck, type RpsHand } from '@ygo/shared';
import { loadEngine } from './engine';
import { type Team } from '@ygo/duel/session';
import { DuelDoc, DuelPlayer, MatchGames, PreGame, Seat } from './hub-doc';

/** The players in seat order, whatever the duel's stage. */
export const seated = (duel: DuelDoc): DuelPlayer[] => (duel.seats ? [duel.players[duel.seats.indexOf(0)]!, duel.players[duel.seats.indexOf(1)]!] : duel.players);

/** The seat a team sits in (while a duel is a pregame, `players` is in seat order: team is the seat). */
export const seatOfTeam = (duel: DuelDoc, team: Team): Seat => (duel.seats ? duel.seats[team] : team);

export function matchView(duel: DuelDoc, team: Team): DuelMatchView | undefined {
    const m = duel.match;
    if (!m) return undefined;
    const mine = seatOfTeam(duel, team), theirs = (1 - mine) as Seat;
    return {
        game: m.game,
        games: m.games ?? 3,
        score: [m.wins[mine], m.wins[theirs]],
        over: !!m.over,
        ...(m.over ? { winner: m.winner === undefined || m.winner === null ? null : m.winner === mine ? ('me' as const) : ('opp' as const) } : {}),
        ...(duel.next ? { next: duel.next.toHexString() } : {}),
        ...(duel.rps ? { rps: { mine: duel.rps.hands[team], theirs: duel.rps.hands[1 - team]!, won: duel.rps.winner === team } } : {}),
    };
}

export const BEATS: Record<RpsHand, RpsHand> = { rock: 'scissors', paper: 'rock', scissors: 'paper' };

/** Joey's hand in a shadow match: a winning one a little more than half the time. */
const luckyHand = (theirs: RpsHand): RpsHand => (randomBytes(1)[0]! < 77 ? (Object.keys(BEATS) as RpsHand[]).find((h) => BEATS[h] === theirs)! : randomHand());
export const randomHand = (): RpsHand => (['rock', 'paper', 'scissors'] as const)[randomBytes(1)[0]! % 3]!;

/**
 * Moves a pregame as far as it goes by itself: the bot throws its hand, chooses to go first and
 * keeps its deck; two hands thrown decide rock-paper-scissors (or tie, and are thrown again).
 * True once everything is in and the game can start.
 */
export function settle(duel: DuelDoc): boolean {
    const pre = duel.pre!, m = duel.match!;
    for (;;) {
        for (const s of [0, 1] as const) {
            if (!duel.players[s]!.bot) continue;
            // (Joey's luck in a shadow match is settled once the player's hand is in.)
            const lucky = duel.players[s]!.shadow === 'luck', theirs = pre.rps[1 - s];
            if (pre.chooser === null && !pre.rps[s] && (!lucky || theirs)) pre.rps[s] = lucky ? luckyHand(theirs!) : randomHand();
            if (pre.chooser === s && pre.first === null) pre.first = true;
            pre.decks[s] ??= m.current[s];
        }
        const [a, b] = pre.rps;
        if (pre.chooser !== null || !a || !b) break;
        if (a === b) {
            pre.tied = a;
            pre.ties = (pre.ties ?? 0) + 1;
            pre.rps = [null, null];
            continue;
        }
        pre.hands = [a, b];
        pre.chooser = BEATS[a] === b ? 0 : 1;
        delete pre.tied;
    }
    return pre.chooser !== null && pre.first !== null && !!pre.decks[0] && !!pre.decks[1];
}

/** A side-decked deck is the registered one with cards moved between its parts, each part the size it was. */
export async function sidedFrom(registered: MatchDeck, deck: MatchDeck): Promise<boolean> {
    const engine = await loadEngine();
    const all = (d: MatchDeck) => [...d.main, ...d.extra, ...d.side].sort((x, y) => x - y).join(',');
    return all(registered) === all(deck) && deck.main.length === registered.main.length && deck.extra.length === registered.extra.length
        && deck.extra.every((c) => engine.isExtra(c)) && !deck.main.some((c) => engine.isExtra(c));
}

/** The first pregame of a match between two seated players, with the decks they registered. */
export function openMatch(id: ObjectId, players: DuelPlayer[], decks: [MatchDeck, MatchDeck], games: MatchGames = 3): Pick<DuelDoc, 'status' | 'players' | 'match' | 'pre'> {
    const duel = {
        status: 'pregame' as const,
        players,
        match: { id, game: 1, ...(games !== 3 ? { games } : {}), wins: [0, 0] as [number, number], registered: decks, current: decks },
        // Game 1 is played with the decks as registered.
        pre: { rps: [null, null], chooser: null, why: 'rps', first: null, decks: [decks[0], decks[1]] } as PreGame,
    };
    settle(duel as DuelDoc);
    return duel;
}

/** How long a rival may leave a request to call it off unanswered before the one who asked can end it without them. */
export const AWAY_MS = 24 * 3_600_000;
/** When that is, for a duel where nothing has happened since `since`. */
export const endsAlone = (since: Date) => ({ at: new Date(since.getTime() + AWAY_MS).toISOString(), now: Date.now() - since.getTime() >= AWAY_MS });

export function pregameView(duel: DuelDoc, seat: Seat): DuelPregameView {
    const pre = duel.pre!, m = duel.match!;
    const other = (1 - seat) as Seat, rival = duel.players[other]!;
    const side = (s: Seat) => (s === seat ? ('me' as const) : ('opp' as const));
    return {
        game: m.game,
        games: m.games ?? 3,
        score: [m.wins[seat], m.wins[other]],
        rival: { name: rival.name, bot: rival.bot },
        ...(pre.chooser === null ? { rps: { mine: pre.rps[seat], ...(pre.tied ? { tied: pre.tied, ties: pre.ties } : {}) } } : {
            chooser: { side: side(pre.chooser), why: pre.why, ...(pre.hands ? { hands: { mine: pre.hands[seat], theirs: pre.hands[other] } } : {}), chosen: pre.first !== null },
        }),
        // Side decking, from game 2 on: your deck as it stands, never the rival's.
        ...(m.game > 1 ? { siding: { deck: pre.decks[seat] ?? m.current[seat], done: !!pre.decks[seat], rivalDone: !!pre.decks[other] } } : {}),
        ...(duel.callOffBy === seat ? { callOff: 'asked' as const, callOffAlone: endsAlone(duel.updatedAt) } : duel.callOffBy === other ? { callOff: 'asking' as const } : {}),
    };
}
