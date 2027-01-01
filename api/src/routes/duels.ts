import { ObjectId } from 'mongodb';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { BOT_LEVELS, CardIdSchema, DeviceAnswersSchema, PregameActionSchema, STARTER_DECKS, borrowKey, borrowedDeck, copyLimitsAt, deckProblem, duelistById, duelistHasEra, ownedCountsById } from '@ygo/shared';
import { z } from 'zod';
import { DUEL_SOCKETS_PER_PLAYER, duelsCollection, type Deck, type DuelDoc, type DuelProblem, type Seat } from '../duel/hub';
import type { Team } from '@ygo/duel/session';
import { dateOf } from '../game/banlist';
import { findPlayer, findSeries } from '../game/series';
import { loadUser, requireAuth } from '../middleware/requireAuth';
import { requireSeriesMember } from '../middleware/requireSeriesMember';

/** A duelist from the anime to practice against (only against the bot): one of the roster. */
const DuelistSchema = z
    .strictObject({ id: z.string().max(40), era: z.string().max(12).optional() })
    .refine((d) => !!duelistById(d.id) && (!d.era || duelistHasEra(duelistById(d.id)!, d.era)));
/** Against the bot, the match is best of 3 or a single game (against the rival, always best of 3). */
const GamesSchema = z.union([z.literal(1), z.literal(3)]);
/** A duelist's deck to play with, in place of a saved one (practice only): `id:era`, one of the roster's. */
const BorrowSchema = z.string().max(60).refine((key) => !!borrowedDeck(key));
const StartBodySchema = z
    .strictObject({ deckId: z.string().regex(/^[\w-]{1,64}$/).optional(), borrow: BorrowSchema.optional(), against: z.enum(['bot', 'solo', 'rival', 'run']), level: z.enum(BOT_LEVELS).optional(), duelist: DuelistSchema.optional(), games: GamesSchema.optional() })
    .refine((b) => (!b.duelist || b.against === 'bot') && (!b.games || b.against === 'bot' || b.against === 'run'))
    // One deck: a saved one, or (only in practice) a borrowed one.
    .refine((b) => !!b.deckId !== !!b.borrow && (!b.borrow || (b.against !== 'rival' && b.against !== 'run')));
/** A guest's practice duel: the deck comes from the browser (guests keep their campaign there). */
const GuestBodySchema = z.strictObject({
    deck: z.strictObject({ main: z.array(CardIdSchema).min(40).max(60), extra: z.array(CardIdSchema).max(15), side: z.array(CardIdSchema).max(15).optional() }),
    setName: z.string().min(1).max(200),
    against: z.enum(['bot', 'solo']),
    level: z.enum(BOT_LEVELS).optional(),
    duelist: DuelistSchema.optional(),
    games: GamesSchema.optional(),
}).refine((b) => (!b.duelist && !b.games) || b.against === 'bot');
/** A guest's duel is opened with its token: a header, or (WebSocket, which can't send headers) the query. */
const guestToken = (request: FastifyRequest) => {
    const header = request.headers['x-duel-token'];
    const query = (request.query as { token?: unknown } | undefined)?.token;
    const token = typeof header === 'string' ? header : typeof query === 'string' ? query : undefined;
    return token && token.length <= 64 ? token : undefined;
};
const AcceptBodySchema = z.strictObject({ deckId: z.string().regex(/^[\w-]{1,64}$/) });

const PROBLEMS: Record<DuelProblem, [number, string]> = {
    'no-set': [404, 'No set by that name'],
    'no-deck': [404, 'No saved deck with that id'],
    'deck-illegal': [409, 'That deck breaks the current banlist, or has cards you no longer own. Open it in the Deck Builder to fix it'],
    'unknown-card': [409, 'That deck has a card the duel engine does not know yet'],
    busy: [409, 'A duel is already open: finish or leave it first'],
    finished: [409, 'This series has played every set'],
    'no-rival': [409, 'This series has no rival to duel right now'],
    'not-yours': [409, 'You challenged this duel; your rival accepts it'],
    'not-waiting': [409, 'That challenge is no longer open'],
    'not-now': [409, 'That can\'t be done right now'],
    'bad-side': [409, 'That isn\'t your registered deck with cards swapped: each part must keep its size'],
    'too-many': [409, 'Too many practice duels are open or were started lately: finish or leave one, or try again later'],
    'not-saved': [409, "Save this set's packs before dueling your rival"],
    'rival-not-saved': [409, "Your rival hasn't saved this set's packs yet"],
    'rival-not-ready': [409, "Your rival couldn't put a deck together: try again in a moment"],
    'report-pending': [409, 'A result is waiting for confirmation: answer it before dueling'],
    'too-long': [413, 'This duel has grown too long to keep'],
};
/**
 * The most one upload of a device game's answers weighs. The page sends the few answers given
 * since its last upload; a whole game at once (after a spell offline) is some tens of KB.
 */
const ANSWERS_BODY_BYTES = 256 * 1024;
const fail = (reply: FastifyReply, problem: DuelProblem) => reply.code(PROBLEMS[problem][0]).send({ error: PROBLEMS[problem][1] });

/** A duel's public summary (no decks, no answers). */
const summary = (d: DuelDoc) => ({
    id: d._id.toHexString(),
    seriesId: d.seriesId?.toHexString() ?? null,
    guest: !!d.guestTokenHash,
    kind: d.kind,
    // Against the bot rival of a solo run: its result counts.
    ...(d.run ? { run: true } : {}),
    status: d.status,
    setName: d.setName,
    mode: d.mode,
    // A game of a match (best of 3, or a single game): which one, and the games won by each player (in `players` order).
    // Once it's over, `winner`: who won it (an index in `players`; null: drawn or called off).
    ...(d.match ? { match: { game: d.match.game, games: d.match.games ?? 3, wins: d.players.map((_p, i) => d.match!.wins[seatOf(d, i)]!), over: !!d.match.over, ...(d.match.over ? { winner: matchWinner(d) } : {}) } } : {}),
    ...(d.next ? { next: d.next.toHexString() } : {}),
    challenger: d.players.find((p) => !p.bot && (!d.challengerId || p.userId?.equals(d.challengerId)))?.name ?? '',
    challengerId: d.challengerId?.toHexString() ?? null,
    // A bot from the anime says who it is (`duelist`, in the deck of `era`).
    players: d.players.map((p) => ({ name: p.name, bot: p.bot, ...(p.duelist ? { duelist: p.duelist, era: p.era } : {}) })),
    winner: d.winner,
});
/** The seat of the player at `index` in `players` (they're by team once it's on). */
const seatOf = (d: DuelDoc, index: number) => (d.seats ? d.seats[index]! : index);
/** Who won the match, as an index in `players` (null: drawn, or called off). */
const matchWinner = (d: DuelDoc): number | null => {
    const won = d.match?.winner;
    return won === null || won === undefined ? null : d.players.findIndex((_p, i) => seatOf(d, i) === won);
};

/** Who a practice match was against, for the record: the duelist from the anime, or the practice bot. */
const opponentKey = (d: DuelDoc) => d.players.find((p) => p.bot)?.duelist ?? 'bot';

/**
 * Duels, played on the server's rules engine:
 *   POST /series/:seriesId/duels         { deckId, against: bot | solo | rival | run, level?, duelist?, games? }: practice now, or challenge the rival
 *   POST /duels/practice                  { deck, setName, against: bot | solo, level?, duelist?, games? }: a guest's practice duel; returns its token
 *                                         (duelist { id, era? }: the bot is that duelist from the anime, with their deck and level)
 *                                         (games: 3, best of 3, the default; or 1, a single game: against the bot only)
 *   GET  /series/:seriesId/duels/open     the open duel you can play or answer, if any
 *   GET  /duels/practice/record           your practice matches won, lost and drawn, by bot (all series), and the decks won
 * In practice `borrow` (`id:era`) takes the place of `deckId`: a duelist's deck, if it's a starter or was won.
 *   GET  /duels/:duelId                   its summary, and your state once it's on
 *   POST /duels/:duelId/accept            { deckId }: the rival takes the challenge
 *   POST /duels/:duelId/decline           the rival turns it down (or the challenger withdraws it)
 *   POST /duels/:duelId/pregame           before a game of a match: { rps } | { first } | { deck }
 *   POST /duels/:duelId/concede
 *   POST /duels/:duelId/answers           { from, answers, end? }: a game played on your device (against the bot)
 *   GET  /duels/:duelId/live              WebSocket: the duel as it happens, and your answers
 * A guest's duel is opened with its token (the `x-duel-token` header, or `?token=` on the WebSocket).
 */
export async function duelRoutes(app: FastifyInstance): Promise<void> {
    const seriesGuard = { preHandler: [requireAuth, requireSeriesMember], config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

    /** The saved deck, checked against the player's cards and the banlist as they are now. */
    async function deckFor(seriesId: ObjectId, userId: ObjectId, deckId: string): Promise<Deck | DuelProblem> {
        const [series, player] = await Promise.all([findSeries(app.db, seriesId), findPlayer(app.db, seriesId, userId)]);
        const deck = player?.savedDecks.find((d) => d.id === deckId);
        if (!series || !player || !deck) return 'no-deck';
        // The side deck comes along: it's what the main deck trades cards with between a match's games.
        const side = deck.sideDeck ?? [];
        const cards = new Map((await app.catalog.cardsByIds([...deck.mainDeck, ...deck.extraDeck, ...side])).map((c) => [c.id, c]));
        if (deck.mainDeck.length < 40 || deckProblem({ ...deck, sideDeck: side }, cards, ownedCountsById(player.collection), new Set(series.bannedCardIds), copyLimitsAt(await dateOf(app, series)))) return 'deck-illegal';
        return { main: deck.mainDeck, extra: deck.extraDeck, side };
    }

    /** The decks won from the bots: `id:era` of every practice match this player won against a duelist, in any series. */
    async function beatenBy(userId: ObjectId): Promise<string[]> {
        const over = await duelsCollection(app.db)
            .find({ kind: 'practice', run: { $exists: false }, challengerId: userId, 'match.over': true, 'players.duelist': { $exists: true } }, { projection: { players: 1, seats: 1, match: 1 } })
            .toArray();
        const keys = new Set<string>();
        for (const d of over) {
            const winner = matchWinner(d), bot = d.players.find((p) => p.bot);
            if (winner !== null && !d.players[winner]!.bot && bot?.duelist) keys.add(borrowKey(bot.duelist, bot.era ?? duelistById(bot.duelist)?.eras[0]?.id ?? ''));
        }
        return [...keys];
    }
    /** A duelist's deck, if this player may borrow it: a starter, or one they won. */
    async function borrowedFor(userId: ObjectId, key: string): Promise<Deck | DuelProblem> {
        const found = borrowedDeck(key);
        if (!found || !(STARTER_DECKS.includes(key) || (await beatenBy(userId)).includes(key))) return 'no-deck';
        return { main: found.deck.main, extra: found.deck.extra, side: found.deck.side ?? [] };
    }

    /** The duel named in the URL, if it's yours: you're in it (or the one challenged), or you hold a guest duel's token. */
    async function visibleDuel(request: FastifyRequest): Promise<DuelDoc | null> {
        const { duelId } = request.params as { duelId: string };
        const duel = /^[0-9a-f]{24}$/.test(duelId) ? await app.duels.find(new ObjectId(duelId)) : null;
        if (!duel) return null;
        if (duel.guestTokenHash) return app.duels.teamOf(duel, null, guestToken(request)) === null ? null : duel;
        const userId = request.user?._id;
        const series = userId && duel.seriesId && (await findSeries(app.db, duel.seriesId));
        if (!userId || !series || !series.memberIds.some((m) => m.equals(userId)) || (duel.kind === 'practice' && !duel.challengerId?.equals(userId))) return null;
        return duel;
    }
    async function duelFor(request: FastifyRequest, reply: FastifyReply): Promise<DuelDoc | null> {
        const duel = await visibleDuel(request);
        if (!duel) reply.code(404).send({ error: 'No such duel' });
        return duel;
    }
    const teamIn = (duel: DuelDoc, request: FastifyRequest): Team | null => app.duels.teamOf(duel, request.user?._id ?? null, guestToken(request));

    app.post('/series/:seriesId/duels', seriesGuard, async (request, reply) => {
        const body = StartBodySchema.safeParse(request.body);
        if (!body.success) return reply.code(400).send({ error: 'Invalid input' });
        const user = request.user!, series = request.series!;
        const { deckId, borrow } = body.data;
        const deck = borrow ? await borrowedFor(user._id, borrow) : await deckFor(series._id, user._id, deckId!);
        if (typeof deck === 'string') return fail(reply, deck);
        // (A borrowed deck is no saved deck: it's kept under its own name.)
        const duel = await app.duels.create({ seriesId: series._id, userId: user._id, name: user.duelistName, deck, deckId: borrow ? `borrowed:${borrow}` : deckId!, against: body.data.against, level: body.data.level, duelist: body.data.duelist, games: body.data.games });
        if (typeof duel === 'string') return fail(reply, duel);
        if (duel.kind === 'rival') {
            const rivalId = series.memberIds.find((m) => !m.equals(user._id))!;
            app.notify(rivalId, 'duel-challenge', series._id, { seriesName: series.name, from: user.duelistName, setName: duel.setName, duelId: duel._id.toHexString() });
        }
        return reply.code(201).send({ duel: summary(duel) });
    });

    app.post('/duels/practice', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
        const body = GuestBodySchema.safeParse(request.body);
        if (!body.success) return reply.code(400).send({ error: 'Invalid input' });
        const { deck, setName, against, level, duelist, games } = body.data;
        // Practice only, so no collection or banlist check: just real cards, at most 3 of each.
        const ids = [...deck.main, ...deck.extra, ...(deck.side ?? [])];
        const counts = new Map<number, number>();
        for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
        const known = await app.catalog.cardsByIds([...counts.keys()]);
        if (known.length !== counts.size || [...counts.values()].some((n) => n > 3)) return reply.code(409).send({ error: 'That deck is not legal' });
        const created = await app.duels.createGuest({ deck: { ...deck, side: deck.side ?? [] }, setName, against, level, duelist, games, from: request.ip });
        if (typeof created === 'string') return fail(reply, created);
        return reply.code(201).send({ duel: summary(created.duel), token: created.token });
    });

    app.get('/series/:seriesId/duels/open', { preHandler: [requireAuth, requireSeriesMember] }, async (request) => {
        const userId = request.user!._id, seriesId = request.series!._id;
        await app.duels.closeStale(seriesId);
        const open = await duelsCollection(app.db)
            .find({ seriesId, status: { $in: ['waiting', 'pregame', 'active'] }, $or: [{ kind: 'rival' }, { challengerId: userId }] })
            .sort({ createdAt: -1 })
            .toArray();
        // Each with the saved deck the asker brought to it (their own only: the rival's stays unsaid).
        return { duels: open.map((d) => ({ ...summary(d), deckId: d.players.find((p) => p.userId?.equals(userId))?.deckId ?? null })) };
    });

    // Your practice matches against the bots, all series together: by opponent (a duelist's id, or
    // `bot` for the practice bot), the matches won, lost and drawn.
    app.get('/duels/practice/record', { preHandler: requireAuth }, async (request) => {
        const userId = request.user!._id;
        const over = await duelsCollection(app.db)
            .find({ kind: 'practice', run: { $exists: false }, challengerId: userId, 'match.over': true }, { projection: { players: 1, seats: 1, match: 1 } })
            .toArray();
        const record: Record<string, { won: number; lost: number; drawn: number }> = {};
        for (const d of over) {
            const r = (record[opponentKey(d)] ??= { won: 0, lost: 0, drawn: 0 });
            const winner = matchWinner(d);
            if (winner === null) r.drawn++;
            else if (d.players[winner]!.bot) r.lost++;
            else r.won++;
        }
        // And the decks won along the way (a duelist's deck is lent to whoever beats them with it).
        return { record, beaten: await beatenBy(userId) };
    });

    app.get('/duels/:duelId', { preHandler: loadUser }, async (request, reply) => {
        const duel = await duelFor(request, reply);
        if (!duel) return;
        const team = teamIn(duel, request);
        // Before a game of a match: what's still to be done (a hand to throw, who goes first, side decking).
        if (team !== null && duel.status === 'pregame') return { duel: summary(duel), state: null, pregame: app.duels.pregameView(duel, team as Seat) };
        if (team === null || !(duel.status === 'active' || (duel.status === 'finished' && duel.setup))) return { duel: summary(duel), state: null, ...(team !== null && duel.match ? { match: app.duels.matchView(duel, team) } : {}) };
        // Played on the player's device: what it takes to play it there (or look at it again).
        if (duel.setup?.onDevice) {
            return { duel: summary(duel), state: null, device: await app.duels.onDevice(duel, team), ...(duel.match ? { match: app.duels.matchView(duel, team) } : {}) };
        }
        try {
            return { duel: summary(duel), state: (await app.duels.stateFor(duel, team)).state };
        } catch (error) {
            // A duel the server can't rebuild: say why (so it can be reported and fixed) and let the
            // player end it, rather than a bare server error every time they look.
            request.log.error({ err: error, duel: duel._id }, 'duel could not be loaded');
            return { duel: summary(duel), state: null, broken: error instanceof Error ? error.message : String(error) };
        }
    });

    // The duel as stored (its setup and every answer), for a player in it: a duel the server can't
    // rebuild is downloaded from its error screen and replayed locally (scripts/replay-duel.ts).
    app.get('/duels/:duelId/record', { preHandler: loadUser }, async (request, reply) => {
        const duel = await duelFor(request, reply);
        if (!duel) return;
        if (teamIn(duel, request) === null || !duel.setup) return reply.code(404).send({ error: 'Not found' });
        // Between two players it holds what neither may see while they play: the rival's deck and
        // the seed the cards are dealt from. It's theirs once the duel (and its match) is over.
        // (Against the bot there's nothing to hide: the game is played on the player's own device.)
        if (duel.players.every((p) => !p.bot) && !(await app.duels.settled(duel))) {
            return reply.code(409).send({ error: 'The record of a duel against your rival can be downloaded once the match is over' });
        }
        return { id: duel._id.toHexString(), status: duel.status, setup: duel.setup, answers: duel.answers };
    });

    app.post('/duels/:duelId/accept', { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request, reply) => {
        const body = AcceptBodySchema.safeParse(request.body);
        if (!body.success) return reply.code(400).send({ error: 'Invalid input' });
        const duel = await duelFor(request, reply);
        if (!duel) return;
        if (!duel.seriesId) return fail(reply, 'not-waiting');
        const user = request.user!;
        const deck = await deckFor(duel.seriesId, user._id, body.data.deckId);
        if (typeof deck === 'string') return fail(reply, deck);
        const accepted = await app.duels.accept({ duel, userId: user._id, name: user.duelistName, deck, deckId: body.data.deckId });
        if (typeof accepted === 'string') return fail(reply, accepted);
        return { duel: summary(accepted) };
    });

    app.post('/duels/:duelId/decline', { preHandler: requireAuth }, async (request, reply) => {
        const duel = await duelFor(request, reply);
        if (!duel) return;
        if (!(await app.duels.decline(duel, request.user!._id))) return fail(reply, 'not-waiting');
        return reply.code(204).send();
    });

    app.post('/duels/:duelId/pregame', { preHandler: loadUser, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
        const body = PregameActionSchema.safeParse(request.body);
        if (!body.success) return reply.code(400).send({ error: 'Invalid input' });
        const duel = await duelFor(request, reply);
        if (!duel) return;
        const seat = teamIn(duel, request);
        if (seat === null || duel.status !== 'pregame') return fail(reply, 'not-now');
        const after = await app.duels.pregame(duel, seat as Seat, body.data);
        if (typeof after === 'string') return fail(reply, after);
        // The game may have started on this very step: then the players have teams, not seats.
        if (after.status === 'pregame') return { duel: summary(after), pregame: app.duels.pregameView(after, seat as Seat) };
        // Started: how rock-paper-scissors went (when it decided this game) and whether you go first,
        // so a throw that loses to the bot (it chooses at once) shows the showdown before the deal.
        const team = after.seats ? after.seats.indexOf(seat as Seat) : seat;
        const rps = app.duels.matchView(after, team as Team)?.rps;
        return { duel: summary(after), started: { ...(rps ? { rps } : {}), first: team === 0 } };
    });

    app.post('/duels/:duelId/concede', { preHandler: loadUser }, async (request, reply) => {
        const duel = await duelFor(request, reply);
        if (!duel) return;
        const team = teamIn(duel, request);
        // Before a game starts, giving up gives the match up.
        if (team !== null && duel.status === 'pregame') {
            await app.duels.forfeit(duel, team as Seat);
            return reply.code(204).send();
        }
        if (team === null || duel.status !== 'active') return reply.code(409).send({ error: 'That duel is not being played' });
        // ?match=1 gives the whole match up, not only this game.
        await app.duels.concede(duel, team, !!(request.query as { match?: unknown }).match);
        return reply.code(204).send();
    });

    app.post('/duels/:duelId/answers', { preHandler: loadUser, bodyLimit: ANSWERS_BODY_BYTES, config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (request, reply) => {
        const body = DeviceAnswersSchema.safeParse(request.body);
        if (!body.success) return reply.code(400).send({ error: 'Invalid input' });
        const duel = await duelFor(request, reply);
        if (!duel) return;
        const team = teamIn(duel, request);
        if (team === null) return fail(reply, 'not-now');
        const after = await app.duels.record(duel, team, body.data);
        if (typeof after === 'string') return fail(reply, after);
        return { duel: summary(after), ...(after.match ? { match: app.duels.matchView(after, team) } : {}) };
    });

    // A player with the duel already open in too many windows is refused before another socket
    // opens (a plain 429, so the page's retries back off; a socket opened and shut again would
    // have it knock every second). Anyone else is answered once it's open, as before.
    const roomToWatch = async (request: FastifyRequest, reply: FastifyReply) => {
        const duel = await visibleDuel(request);
        const team = duel ? teamIn(duel, request) : null;
        if (duel && team !== null && app.duels.watching(duel, team) >= DUEL_SOCKETS_PER_PLAYER) {
            return reply.code(429).send({ error: 'This duel is open in too many windows' });
        }
    };

    app.get('/duels/:duelId/live', { websocket: true, preHandler: [loadUser, roomToWatch] }, async (socket, request) => {
        const duel = await visibleDuel(request);
        // (A game played on the device has no live socket: the page plays it.)
        const team = duel && duel.status === 'active' && !duel.setup?.onDevice ? teamIn(duel, request) : null;
        if (!duel || team === null) return socket.close(4404, 'No such duel');
        const after = (request.query as { after?: unknown }).after;
        app.duels.connect(duel, team, socket, typeof after === 'string' ? after : undefined);
    });
}

/** The shape replies carry, for the tests to read them by. */
export type DuelSummary = ReturnType<typeof summary>;
