import { randomBytes } from 'node:crypto';
import { MongoServerError, ObjectId } from 'mongodb';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { BOT_NAMES, DUEL_MAX_ANSWERS, DUEL_MAX_ANSWER_BYTES, DuelClientMessageSchema, cardVersionAt, duelistById, duelistDeck, ruleEraFor, resolveSetIndex, type BotLevel, type DuelModeId, type DuelServerMessage, type DuelState, type MatchDeck, type RpsHand } from '@ygo/shared';
import { confirmReport, dropPendingReport, findPendingReport, playableSet, reportDuoMatch, reportSoloMatch } from '../game/matches';
import { findSeries } from '../game/series';
import { notificationsCollection } from '../game/notifications';
import { engineDataId } from '@ygo/duel/engine';
import { engineFaulted, loadEngine } from './engine';
import { DUEL_RULES, DuelSession, type DuelSetup, type Team } from '@ygo/duel/session';
import { WS_TRY_AGAIN_LATER, hangUp, messageBudget } from '../ws-limits';
import { decodeAnswer as decode, encodeAnswer as encode } from '@ygo/duel/answers';
import { sideDeck } from '@ygo/duel/side';
import { SHADOW_POWER, SHADOW_VERSION } from '@ygo/duel/shadow';
import { duelsCollection, type DuelDoc, type DuelPlayer, type MatchGames, type MatchInfo, type Seat } from './hub-doc';
import { DUEL_MESSAGES, DUEL_MESSAGES_WAITING, DUEL_SOCKETS_PER_PLAYER, GUEST_DUEL_MS, GUEST_KEPT_BYTES, GUEST_OPEN_DUELS, GUEST_STORED_DUELS, OPEN, USER_DAILY_PRACTICE, USER_OPEN_PRACTICE, hashGuestToken } from './hub-limits';
import type { Deck, DuelHub, DuelProblem, Opponent, PracticeDuelist } from './hub-types';
import { endsAlone, matchView, openMatch, pregameView, seatOfTeam, seated, settle, sidedFrom } from './hub-rules';

/*
 * Duels: stored in Mongo as their setup and every answer (enough to rebuild one exactly),
 * held in memory while played, and streamed to each player over a WebSocket.
 *
 * A practice duel is against the bot (a mirror of your deck) and records nothing; in solo
 * practice the bot only passes its turns. Guests practice too: their duel belongs to no series
 * and is opened with a secret token, and storage drops it after a day. A rival
 * duel is between the two members of a duo series: one challenges with a deck, the other
 * accepts with theirs, and the result goes through the series like a confirmed report.
 *
 * A practice game is played on the player's device (DuelSetup.onDevice): the engine and the bot
 * run in their browser, and the server only keeps its answers and books how it ended (`record`).
 * Rival duels are played here, and so are practice games begun before that.
 *
 * A duel against the rival or the bot is a game of a match, best of 3. Each game is a duel of its
 * own (its own document, setup and answers), linked by `match`. Before a game there's a pregame:
 * game 1 opens with rock-paper-scissors, whose winner chooses who goes first; before games 2 and
 * 3 both players may swap cards with their side deck, and the loser of the last game chooses who
 * goes first (a coin, after a drawn game). The series is booked once, when the match is decided.
 */

export { encode, decode };
export * from './hub-doc';
export { DUEL_SOCKETS_PER_PLAYER, GUEST_KEPT_BYTES, GUEST_OPEN_DUELS, GUEST_STORED_DUELS, USER_DAILY_PRACTICE, USER_OPEN_PRACTICE, hashGuestToken } from './hub-limits';
export * from './hub-types';
const newSeed = (): DuelSetup['seed'] => {
    const b = randomBytes(32);
    // Xoshiro256** must not be seeded with all zeros.
    return [0, 8, 16, 24].map((o) => (b.readBigUInt64LE(o) | (o === 0 ? 1n : 0n)).toString()) as DuelSetup['seed'];
};

const IDLE_MS = 30 * 60_000;

export function createDuelHub(app: FastifyInstance, { engineHost }: { /** Where browsers fetch the engine data from (IMAGE_HOST). */ engineHost?: string } = {}): DuelHub {
    const duels = () => duelsCollection(app.db);
    const live = new Map<string, { session: DuelSession; stored: number; touched: number; /** When something last happened in it, as stored. */ moved: Date; finished?: boolean }>();
    const sockets = new Map<string, Set<{ socket: WebSocket; team: Team }>>();
    /** By duel: the team that gave it up (it knows how it ended), until the result is booked. */
    const quitters = new Map<string, Team>();
    /** `duel:team` pairs told it's their move, until they open the duel (one notification for a run of moves). */
    const toldTurn = new Set<string>();
    /** The teams with the duel open right now. */
    const present = (id: string) => new Set([...(sockets.get(id) ?? [])].map((s) => s.team));
    // One change at a time per duel, so answers are stored in the order they were played.
    const queues = new Map<string, Promise<unknown>>();
    const serial = <T>(id: string, task: () => Promise<T>): Promise<T> => {
        const run = (queues.get(id) ?? Promise.resolve()).then(task, task);
        queues.set(id, run.catch(() => undefined));
        return run;
    };

    // Duels nobody has touched for a while leave memory; they're rebuilt from storage on return. A finished
    // duel stays the same while (its session and log at hand for debugging), then goes the same way; the stored
    // record (setup and every answer) is kept for good and replays it (scripts/replay-duel.ts).
    const sweep = setInterval(() => {
        const now = Date.now();
        for (const [id, entry] of live) {
            if (now - entry.touched > IDLE_MS && !sockets.get(id)?.size) {
                entry.session.destroy();
                live.delete(id);
            }
        }
    }, 60_000);
    sweep.unref();
    app.addHook('onClose', async () => {
        clearInterval(sweep);
        for (const { session } of live.values()) session.destroy();
        live.clear();
    });

    /**
     * The engine itself failed (not a rule: see `engineFaulted`): it's broken for every duel, so all
     * the duels in memory are dropped, unsaved step and all, and a new engine is started. Each duel
     * is rebuilt from storage the next time one of its players does anything. True if it was that.
     */
    async function recover(error: unknown): Promise<boolean> {
        if (!engineFaulted(error)) return false;
        app.log.error({ err: error, duels: live.size }, 'the duel engine failed: starting a new one');
        // Not destroyed: their handles belong to the broken core.
        live.clear();
        await (await loadEngine()).revive();
        return true;
    }

    async function sessionOf(duel: DuelDoc) {
        const id = duel._id.toHexString();
        const cached = live.get(id);
        if (cached) {
            cached.touched = Date.now();
            return cached;
        }
        const engine = await loadEngine();
        // After a restart, relearn any alternate passcodes the decks use before rebuilding.
        await unknownCards(duel.setup!.decks.flatMap((d) => [...d.main, ...d.extra]));
        // The answers as they're stored now: the caller's copy of the duel may be from when its
        // page connected, many moves ago.
        const latest = await duels().findOne({ _id: duel._id });
        if (latest) Object.assign(duel, latest);
        const callOffBy = latest?.callOffBy ?? null;
        const stored = duel.answers.map(decode);
        let session = new DuelSession(engine, duel.setup!);
        try {
            session.start(stored);
        } catch (error) {
            if (await recover(error)) throw error;
            // Duels from before the fix below lost the answers given right after a rebuild: put
            // them back if every stored answer still fits, and store the repaired list.
            session.destroy();
            session = new DuelSession(engine, duel.setup!);
            try {
                session.start(stored, { repair: true });
            } catch {
                session.destroy();
                throw error;
            }
            await duels().updateOne({ _id: duel._id }, { $set: { answers: session.answers.map(encode), updatedAt: new Date() } });
            app.log.warn({ duel: duel._id, stored: stored.length, repaired: session.answers.length }, 'duel repaired: answers lost after a rebuild were put back');
            duel.answers = session.answers.map(encode);
        }
        // Only what's in storage counts as stored. Answers the rebuild gave by itself after the last
        // stored one (the passes before a new duel's first move, the bot's next move) are saved with
        // the next step: counting them as stored lost them, and the duel couldn't be rebuilt again.
        session.callOffBy = callOffBy;
        const entry = { session, stored: duel.answers.length, touched: Date.now(), moved: latest?.updatedAt ?? duel.updatedAt };
        live.set(id, entry);
        return entry;
    }

    const setOf = async (seriesId: ObjectId) => {
        const series = await findSeries(app.db, seriesId);
        if (!series) return null;
        const timeline = await app.catalog.timeline();
        const setIndex = resolveSetIndex(timeline, series.currentSetName, series.currentSetIndex);
        const set = timeline[setIndex];
        return set ? { series, setIndex, set, timeline } : null;
    };

    /**
     * Takes away what a series has moved past: a challenge to the rival nobody took up before its set
     * was over. It can't be recorded any more, and would block a new one.
     */
    async function closeStale(seriesId: ObjectId, setName: string | null) {
        await duels().updateMany(
            { seriesId, kind: 'rival', status: 'waiting', ...(setName === null ? {} : { setName: { $ne: setName } }) },
            { $set: { status: 'cancelled', updatedAt: new Date() }, $unset: { openKey: '', challengerDeck: '' } },
        );
    }

    /** Why a duel between the two couldn't be recorded now, as `userId` sees it (null: it can). */
    async function recordProblem(at: NonNullable<Awaited<ReturnType<typeof setOf>>>, userId: ObjectId): Promise<DuelProblem | null> {
        if (await findPendingReport(app.db, at.series._id)) return 'report-pending';
        const playable = await playableSet(app.db, at.series, userId, at.timeline);
        return playable === 'not-saved' || playable === 'rival-not-saved' ? playable : null;
    }

    /** Closes the practice duels of runs `userId` is no longer in: nobody can open them to do it. */
    async function closeOrphans(userId: ObjectId) {
        const mine = { challengerId: userId, kind: 'practice' as const, status: { $in: [...OPEN] } };
        const inSeries = (await duels().distinct('seriesId', mine)).filter((id): id is ObjectId => !!id);
        const still = new Set((await Promise.all(inSeries.map((id) => findSeries(app.db, id)))).filter((s) => s?.memberIds.some((m) => m.equals(userId))).map((s) => s!._id.toHexString()));
        const gone = inSeries.filter((id) => !still.has(id.toHexString()));
        if (gone.length) await duels().updateMany({ ...mine, seriesId: { $in: gone } }, { $set: { status: 'cancelled', updatedAt: new Date() }, $unset: { openKey: '' } });
    }

    /** Stores the answers played since the last save, then tells both players what happened. */
    async function persistAndBroadcast(duel: DuelDoc) {
        const id = duel._id.toHexString();
        const entry = live.get(id);
        // A finished duel stays in memory a while (see the sweep) but is booked only once.
        if (!entry || entry.finished) return;
        const { session } = entry;
        const fresh = session.answers.slice(entry.stored).map(encode);
        entry.stored = session.answers.length;
        const finished = session.result !== null;
        entry.moved = new Date();
        const stored = await duels().updateOne(
            { _id: duel._id, status: 'active' },
            {
                ...(fresh.length ? { $push: { answers: { $each: fresh } } } : {}),
                $set: {
                    updatedAt: new Date(),
                    ...(finished ? { status: session.result!.calledOff ? ('cancelled' as const) : ('finished' as const), winner: session.result!.winner, reason: session.result!.reason } : {}),
                    ...(!finished && session.callOffBy !== null ? { callOffBy: session.callOffBy } : {}),
                },
                ...(finished ? { $unset: { openKey: '' as const, callOffBy: '' as const } } : session.callOffBy === null ? { $unset: { callOffBy: '' as const } } : {}),
            },
        );
        // Closed in storage meanwhile (a player deleted their account): nothing more is written of it. Its pages are told by `closed`.
        if (!stored.matchedCount) {
            entry.finished = true;
            return;
        }
        if (finished && !session.result!.calledOff) await keepOrExpire(duel);
        // A finished game moves its match along (the next game, or the match's result booked on the
        // series) before anyone is told, so their next screen shows it.
        if (finished && duel.match) await closeGame(duel, session.result!.winner, !!session.result!.calledOff);
        else if (finished && duel.kind === 'rival' && !session.result!.calledOff && session.result!.winner !== null) await recordResult(duel, duel.players[session.result!.winner]!, duel.players[1 - session.result!.winner]!);
        // (Taken once for each player, however many windows they have the duel open in: taking empties them.)
        const watchers = [...(sockets.get(id) ?? [])];
        const frames = new Map([...present(id)].map((team) => [team, session.takeFrames(team)]));
        for (const s of watchers) send(s.socket, { type: 'state', frames: frames.get(s.team) ?? [], state: stateOf(duel, session, s.team), cursor: session.cursor(s.team) });
        if (finished) {
            entry.finished = true;
            entry.touched = Date.now();
        } else if (fresh.length) tellTurn(duel, session.waitingFor());
    }

    /**
     * A rival moved and the duel now waits on a player who doesn't have it open: they're told it's
     * their move (once, however many moves follow, until they open it).
     */
    function tellTurn(duel: DuelDoc, team: Team | null) {
        const id = duel._id.toHexString();
        if (team === null || duel.kind !== 'rival' || !duel.seriesId || present(id).has(team)) return;
        const player = duel.players[team], rival = duel.players[1 - team];
        if (!player?.userId || !rival || toldTurn.has(`${id}:${team}`)) return;
        toldTurn.add(`${id}:${team}`);
        app.notify(player.userId, 'duel-turn', duel.seriesId, { from: rival.name, setName: duel.setName, duelId: id });
    }

    /**
     * Takes back the move a player is still setting up (its zone, position or Tributes): the duel is
     * rebuilt from the answers before it, and stored that way. Nothing of it had shown on the board.
     */
    async function takeBack(duel: DuelDoc, team: Team, seq: number) {
        const id = duel._id.toHexString();
        const { session } = await sessionOf(duel);
        const answers = session.state(team, id).seq === seq ? session.backAnswers(team) : null;
        const watchers = sockets.get(id) ?? [];
        if (!answers) {
            for (const s of watchers) if (s.team === team) send(s.socket, { type: 'state', frames: [], state: stateOf(duel, session, team), cursor: session.cursor(team) });
            return;
        }
        const rebuilt = new DuelSession(await loadEngine(), duel.setup!);
        rebuilt.start(answers);
        // A request to call the duel off still stands.
        rebuilt.callOffBy = session.callOffBy;
        live.set(id, { session: rebuilt, stored: answers.length, touched: Date.now(), moved: new Date() });
        session.destroy();
        await duels().updateOne({ _id: duel._id, status: 'active' }, { $set: { answers: answers.map(encode), updatedAt: new Date() } });
        for (const s of watchers) send(s.socket, { type: 'state', frames: [], state: stateOf(duel, rebuilt, s.team), cursor: rebuilt.cursor(s.team) });
    }

    /** A rival duel's (or match's) result counts like a confirmed report: the set advances, rewards are booked. */
    async function recordResult(duel: DuelDoc, won: DuelPlayer, lost: DuelPlayer) {
        // Told only to a player who wasn't there for the end: not one watching it, not one who gave it up.
        const id = duel._id.toHexString();
        const there = present(id);
        const quitter = quitters.get(id);
        quitters.delete(id);
        if (quitter !== undefined) there.add(quitter);
        const knows = (p: DuelPlayer) => [...there].some((t) => duel.players[t]?.userId?.equals(p.userId!));
        const winnerId = won.userId!, loserId = lost.userId!;
        const at = await setOf(duel.seriesId!);
        if (!at || at.set.set_name !== duel.setName) return app.log.warn({ duel: duel._id }, 'duel result not recorded: the series is at another set');
        const input = { series: at.series, userId: winnerId, won: true, timeline: at.timeline };
        let report = await reportDuoMatch(app.db, input);
        if (report === 'pending') {
            // A result typed in meanwhile gives way to the one that was played.
            const typed = await dropPendingReport(app.db, at.series._id);
            if (typed) app.log.info({ duel: duel._id, report: typed._id }, 'a pending report gave way to a duel result');
            report = await reportDuoMatch(app.db, input);
        }
        if (typeof report === 'string') return app.log.warn({ duel: duel._id, problem: report }, 'duel result not recorded');
        const fresh = await findSeries(app.db, duel.seriesId!);
        const confirmed = await confirmReport(app.mongo, app.db, { series: fresh!, userId: loserId, reportId: report._id, timeline: at.timeline });
        if (typeof confirmed === 'string') return app.log.warn({ duel: duel._id, problem: confirmed }, 'duel result not confirmed');
        for (const [player, rival, youWon] of [[won, lost.name, true], [lost, won.name, false]] as const) {
            if (!knows(player)) app.notify(player.userId!, 'duel-result', duel.seriesId!, { seriesName: at.series.name, from: rival, setName: duel.setName, youWon });
        }
    }

    /** A match against the bot rival of a solo run is over: it's booked on the run, and the rival learns from it. */
    async function recordRun(duel: DuelDoc, winner: Seat) {
        const at = await setOf(duel.seriesId!), m = duel.match!, seats = seated(duel);
        if (!at?.series.rival || at.set.set_name !== duel.setName) return app.log.warn({ duel: duel._id }, 'run match not recorded: the run is at another set');
        const mySeat: Seat = seats[0]!.bot ? 1 : 0, won = winner === mySeat;
        const reward = await reportSoloMatch(app.mongo, app.db, { series: at.series, userId: duel.challengerId!, won, timeline: at.timeline });
        if (typeof reward === 'string') return app.log.warn({ duel: duel._id, problem: reward }, 'run match not recorded');
        const last = duel.setup ? await shownIn(duel) : null;
        const shown = [...(m.shown?.[mySeat] ?? []), ...(last?.[mySeat] ?? [])];
        const bot = seats[1 - mySeat]!, series = at.series;
        app.runInBackground(() => app.rivals.played(series, bot.deckId ?? '', !won, shown, m.wins[0] + m.wins[1] || 1));
    }

    // ---- matches ------------------------------------------------------------------------------

    const stateOf = (duel: DuelDoc, session: DuelSession, team: Team): DuelState => {
        const match = matchView(duel, team);
        const state = session.state(team, duel._id.toHexString()), alone = state.callOff === 'asked' ? endAlone(duel, session, team) : null;
        return { ...state, ...(match ? { match } : {}), ...(alone ? { callOffAlone: alone } : {}) };
    };

    /** When `team`, who asked to call the duel off, can end it without the rival: only while it's the rival's move that's missing. */
    const endAlone = (duel: DuelDoc, session: DuelSession, team: Team) => {
        const moved = live.get(duel._id.toHexString())?.moved;
        return moved && session.waitingFor() === 1 - team ? endsAlone(moved) : null;
    };

    /** Duels whose surrender gives up the match too (by id), until the game is closed. */
    const givenUp = new Set<string>();

    /**
     * Calling a match off before one of its games starts (a rival who never throws a hand or hands
     * in a deck), as on the board: one asks, the other agrees (or leaves it a day unanswered), and the
     * match ends with no winner and nothing booked. Against the bot there's no one to ask: giving up ends a practice match.
     */
    async function pregameCallOff(duel: DuelDoc, seat: Seat, agree: boolean): Promise<DuelDoc | DuelProblem> {
        if (duel.players.some((p) => p.bot)) return 'not-now';
        const asked = duel.callOffBy ?? null, other = (1 - seat) as Seat;
        const me = duel.players[seat]!, rival = duel.players[other]!;
        const alone = agree && asked === seat && endsAlone(duel.updatedAt).now;
        const tell = (done: boolean) => {
            if (rival.userId && duel.seriesId) app.notify(rival.userId, 'duel-call-off', duel.seriesId, { from: me.name, setName: duel.setName, duelId: duel._id.toHexString(), done, ...(alone ? { alone } : {}) });
        };
        if (!agree) {
            if (asked === null) return 'not-now';
            await duels().updateOne({ _id: duel._id, status: 'pregame' }, { $unset: { callOffBy: '' }, $set: { updatedAt: new Date() } });
            delete duel.callOffBy;
            return duel;
        }
        if (asked !== other && !alone) {
            if (asked === seat) return 'not-now';
            await duels().updateOne({ _id: duel._id, status: 'pregame' }, { $set: { callOffBy: seat, updatedAt: new Date() } });
            duel.callOffBy = seat;
            duel.updatedAt = new Date();
            tell(false);
            return duel;
        }
        // Both agree: the whole match is off, as when a game is called off.
        const match: MatchInfo = { ...duel.match!, over: true, winner: null };
        const done = await duels().findOneAndUpdate(
            { _id: duel._id, status: 'pregame' },
            { $set: { status: 'cancelled', match, winner: null, reason: alone ? `${rival.name} was away too long` : 'Both players agreed to call the match off', updatedAt: new Date() }, $unset: { openKey: '', pre: '', callOffBy: '' } },
            { returnDocument: 'after' },
        );
        if (!done) return 'not-now';
        tell(true);
        return done;
    }

    /** Everything is in: the game is set up (the chooser's pick decides the teams) and dealt. */
    async function activate(duel: DuelDoc): Promise<DuelDoc> {
        const pre = duel.pre!, m = duel.match!;
        const firstSeat = (pre.first ? pre.chooser! : 1 - pre.chooser!) as Seat;
        const seats: [Seat, Seat] = [firstSeat, (1 - firstSeat) as Seat];
        const players = seats.map((s) => duel.players[s]!);
        const shown: Record<string, number> = {};
        const date = await setDate(duel);
        const decks = [await playedAt(pre.decks[seats[0]]!, date, shown), await playedAt(pre.decks[seats[1]]!, date, shown)] as DuelSetup['decks'];
        const botLevel = players.find((p) => p.bot)?.level, power = players.find((p) => p.shadow)?.shadow;
        // Against the bot, the game is played on the player's device: the server only keeps its answers.
        const onDevice = players.some((p) => p.bot) && (await deviceReady());
        const setup: DuelSetup = {
            seed: newSeed(), mode: duel.mode, decks, names: [players[0]!.name, players[1]!.name], bots: [players[0]!.bot, players[1]!.bot], shown, rules: DUEL_RULES,
            ...(botLevel ? { botLevel } : {}),
            ...(onDevice ? { onDevice } : {}),
            ...(power ? { shadow: { team: players.findIndex((p) => p.shadow) as Team, power, v: SHADOW_VERSION } } : {}),
        };
        const match: MatchInfo = { ...m, current: [pre.decks[0]!, pre.decks[1]!] };
        // Rock-paper-scissors, kept by team (the seats are now in turn order) for the showdown.
        const rps = pre.why === 'rps' && pre.hands
            ? { hands: [pre.hands[seats[0]], pre.hands[seats[1]]] as [RpsHand, RpsHand], winner: (seats[0] === pre.chooser ? 0 : 1) as Team }
            : undefined;
        const updated = await duels().findOneAndUpdate(
            { _id: duel._id, status: 'pregame' },
            { $set: { status: 'active', players, seats, setup, match, ...(rps ? { rps } : {}), updatedAt: new Date() }, $unset: { pre: '', callOffBy: '' } },
            { returnDocument: 'after' },
        );
        if (!updated) return duel;
        await start(updated);
        return updated;
    }

    /**
     * A game is over: the match's score moves, and either the match is decided (a majority of its
     * games won, or all of them played) and booked on the series, or the next game's pregame is opened.
     */
    async function closeGame(duel: DuelDoc, winner: Team | null, calledOff: boolean) {
        const m = duel.match!;
        const seats = seated(duel);
        const wonSeat = winner === null ? null : seatOfTeam(duel, winner);
        if (calledOff) {
            m.over = true;
            m.winner = null;
        } else if (givenUp.delete(duel._id.toHexString()) && wonSeat !== null) {
            // The loser gave the whole match up with this game.
            m.wins[wonSeat]++;
            m.over = true;
            m.winner = wonSeat;
        } else {
            if (wonSeat !== null) m.wins[wonSeat]++;
            const games = m.games ?? 3, needed = Math.floor(games / 2) + 1;
            if (m.wins[0] >= needed || m.wins[1] >= needed || m.game >= games) {
                m.over = true;
                m.winner = m.wins[0] === m.wins[1] ? null : m.wins[0] > m.wins[1] ? 0 : 1;
            }
        }
        if (m.over) {
            await duels().updateOne({ _id: duel._id }, { $set: { match: m } });
            if (duel.kind === 'rival' && m.winner !== null && m.winner !== undefined) await recordResult(duel, seats[m.winner]!, seats[1 - m.winner]!);
            if (duel.run && m.winner !== null && m.winner !== undefined) await recordRun(duel, m.winner);
            return;
        }
        // The bot side decks for the next game from what its rival showed in this one and those before.
        const botSeats = ([0, 1] as const).filter((s) => seats[s]!.bot);
        const decks: [MatchDeck | null, MatchDeck | null] = [null, null];
        if (botSeats.length === 1) {
            const shown = await shownIn(duel);
            if (shown) m.shown = [[...(m.shown?.[0] ?? []), ...shown[0]], [...(m.shown?.[1] ?? []), ...shown[1]]];
            const bot = botSeats[0]!;
            decks[bot] = sideDeck(await loadEngine(), m.registered[bot], m.shown?.[1 - bot] ?? [], m.game);
        }
        // The loser chooses who goes first next; after a drawn game, a coin picks who chooses.
        const chooser = (wonSeat === null ? randomBytes(1)[0]! & 1 : 1 - wonSeat) as Seat;
        const now = new Date();
        const next: DuelDoc = {
            _id: new ObjectId(),
            seriesId: duel.seriesId, setIndex: duel.setIndex, setName: duel.setName, kind: duel.kind, status: 'pregame', ...(duel.run ? { run: true as const } : {}),
            ...(duel.openKey ? { openKey: duel.openKey } : {}),
            players: seats, challengerId: duel.challengerId,
            ...(duel.guestTokenHash ? { guestTokenHash: duel.guestTokenHash, ...(duel.guestKey ? { guestKey: duel.guestKey } : {}), expiresAt: new Date(now.getTime() + GUEST_DUEL_MS) } : {}),
            mode: duel.mode, setup: null, engineVersion: duel.engineVersion, answers: [], winner: null, reason: null,
            match: { ...m, game: m.game + 1 },
            pre: { rps: [null, null], chooser, why: wonSeat === null ? 'coin' : 'lost', first: null, decks },
            createdAt: now, updatedAt: now,
        };
        settle(next);
        // No next game with someone who deleted their account as this one ended.
        const humans = seats.flatMap((p) => (p.userId ? [p.userId] : []));
        if (humans.length && !(await duels().findOne({ _id: duel._id, 'players.userId': { $all: humans } }, { projection: { _id: 1 } }))) return;
        // (The finished game gave up its place as the open duel just before this.)
        await duels().insertOne(next);
        await duels().updateOne({ _id: duel._id }, { $set: { match: m, next: next._id } });
        duel.next = next._id;
    }

    /**
     * The cards each seat showed its rival in a finished game (see `DuelSession.shown`): from the
     * session still in memory, or the game played again from its stored answers (a game played on
     * the device). Null if it can't be played again: the bot then plays its deck as registered.
     */
    async function shownIn(duel: DuelDoc): Promise<[number[], number[]] | null> {
        const bySeat = (session: DuelSession): [number[], number[]] => {
            const byTeam = [session.shown(0), session.shown(1)];
            return duel.seats ? [byTeam[duel.seats.indexOf(0)]!, byTeam[duel.seats.indexOf(1)]!] : [byTeam[0]!, byTeam[1]!];
        };
        const cached = live.get(duel._id.toHexString());
        if (cached) return bySeat(cached.session);
        let session: DuelSession | null = null;
        try {
            const stored = await duels().findOne({ _id: duel._id });
            if (!stored?.setup) return null;
            const engine = await loadEngine();
            await unknownCards(stored.setup.decks.flatMap((d) => [...d.main, ...d.extra]));
            session = new DuelSession(engine, stored.setup);
            session.start(stored.answers.map(decode));
            return bySeat(session);
        } catch (error) {
            app.log.warn({ err: error, duel: duel._id }, "a finished game couldn't be played again for the bot's side decking");
            return null;
        } finally {
            session?.destroy();
        }
    }

    const send = (socket: WebSocket, message: DuelServerMessage) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    };

    /** Cards the engine can't play: it's taught the ones it knows by another passcode first. */
    async function unknownCards(codes: number[]) {
        const engine = await loadEngine();
        const unknown = [...new Set(codes)].filter((c) => !engine.cardData(c));
        if (!unknown.length) return [];
        const names = new Map((await app.catalog.cardsByIds(unknown)).map((c) => [c.id, c.name]));
        return unknown.filter((c) => !engine.learn(c, names.get(c) ?? ''));
    }

    /**
     * The deck as the engine plays it at `date`: each card that had an older version then (its
     * original text before an errata, or its 2005 GOAT version) is swapped for it. `shown` maps
     * each swap back, so players still see the card they own.
     */
    async function playedAt(deck: { main: number[]; extra: number[] }, date: string | undefined, shown: Record<string, number>) {
        const names = new Map((await app.catalog.cardsByIds([...deck.main, ...deck.extra])).map((c) => [c.id, c.name]));
        const swap = (code: number) => {
            const version = cardVersionAt(names.get(code) ?? '', date);
            if (!version) return code;
            shown[String(version.code)] = code;
            return version.code;
        };
        return { main: deck.main.map(swap), extra: deck.extra.map(swap) };
    }
    const setDate = async (duel: Pick<DuelDoc, 'setName'>) => (await app.catalog.timeline()).find((s) => s.set_name === duel.setName)?.tcg_date;

    /**
     * A practice duel. Against the bot it's a match like any other (best of 3, or a single game), opening on its pregame: the bot
     * plays a mirror of your deck, or as a duelist from the anime, their deck at their own level.
     * Solo, where the opponent only passes, is one game: it's set up here, and a coin decides who
     * goes first.
     */
    async function practice(id: ObjectId, me: DuelPlayer, deck: Deck, date: string | undefined, mode: DuelModeId, against: Opponent, level: BotLevel = 'normal', chosen?: PracticeDuelist, games: MatchGames = 3): Promise<Partial<DuelDoc>> {
        const duelist = against === 'bot' && chosen ? duelistById(chosen.id) : undefined;
        if (duelist) {
            const { id: era, deck: theirs } = duelistDeck(duelist, chosen?.era);
            const bot: DuelPlayer = { userId: null, name: duelist.name, deckId: null, bot: true, level: duelist.level, duelist: duelist.id, era };
            return openMatch(id, [me, bot], [deck, { main: theirs.main, extra: theirs.extra, side: theirs.side ?? [] }], games);
        }
        const bot: DuelPlayer = against === 'solo'
            ? { userId: null, name: 'Solo Practice', deckId: null, bot: true }
            : { userId: null, name: BOT_NAMES[level], deckId: null, bot: true, level };
        if (against === 'bot') return openMatch(id, [me, bot], [deck, deck], games);
        const players = randomBytes(1)[0]! & 1 ? [me, bot] : [bot, me];
        const shown: Record<string, number> = {};
        const played = await playedAt(deck, date, shown);
        const setup: DuelSetup = {
            seed: newSeed(), mode, decks: [played, played], names: [players[0]!.name, players[1]!.name], bots: [players[0]!.bot, players[1]!.bot], shown, rules: DUEL_RULES,
            ...(against === 'solo' ? { solo: true } : {}),
            ...((await deviceReady()) ? { onDevice: true } : {}),
        };
        return { players, setup };
    }

    /**
     * Whether a browser can play a practice game: the engine data of this version is on the image
     * host (upload-engine.mjs writes done.json last). Until it is, the server plays them itself, and
     * says why. Found: kept for good; missing: asked again a minute later. (No host: the data is
     * served with the web app.)
     */
    let uploaded: { ok: boolean; at: number } | null = null;
    async function deviceReady(): Promise<boolean> {
        if (!engineHost) return true;
        if (uploaded && (uploaded.ok || Date.now() - uploaded.at < 60_000)) return uploaded.ok;
        const id = engineDataId((await loadEngine()).version);
        const ok = await fetch(`${engineHost}/engine/${id}/done.json`, { method: 'HEAD', signal: AbortSignal.timeout(5000) }).then((r) => r.ok, () => false);
        if (!ok) app.log.error({ engine: id }, 'engine data not uploaded, so practice games are played on the server: npx tsx web/scripts/engine/upload-engine.mjs');
        uploaded = { ok, at: Date.now() };
        return ok;
    }

    /** A game played on the device is over: booked as it's told, and the match moves on. */
    async function finishOnDevice(duel: DuelDoc, winner: Team | null, reason: string) {
        const done = await duels().updateOne(
            { _id: duel._id, status: 'active' },
            { $set: { status: 'finished', winner, reason, updatedAt: new Date() }, $unset: { openKey: '', callOffBy: '' } },
        );
        if (done.modifiedCount) await keepOrExpire(duel);
        if (done.modifiedCount && duel.match) await closeGame(duel, winner, false);
    }

    /**
     * A guest's finished duel stops being one that goes after a day, and a player's practice game
     * too big to have been played becomes one (see GUEST_KEPT_BYTES).
     */
    async function keepOrExpire(duel: DuelDoc) {
        if (duel.kind !== 'practice') return;
        if (!duel.guestTokenHash) {
            await duels().updateOne(
                { _id: duel._id, status: 'finished', $expr: { $gt: [{ $bsonSize: '$$ROOT' }, GUEST_KEPT_BYTES] } },
                { $set: { expiresAt: new Date(Date.now() + GUEST_DUEL_MS) } },
            );
            return;
        }
        await duels().updateOne(
            { _id: duel._id, status: 'finished', $expr: { $lte: [{ $bsonSize: '$$ROOT' }, GUEST_KEPT_BYTES] } },
            { $unset: { expiresAt: '' } },
        );
    }

    async function start(duel: DuelDoc) {
        // (A game played on the device starts there, when its page opens it.)
        if (duel.setup?.onDevice) return;
        await sessionOf(duel);
        await persistAndBroadcast(duel);
    }

    const watching = (duel: DuelDoc, team: Team) => [...(sockets.get(duel._id.toHexString()) ?? [])].filter((s) => s.team === team).length;

    /** Removes a guest's abandoned duel outright: from storage, from memory, and from any page still on it. */
    async function drop(_id: ObjectId) {
        const id = _id.toHexString();
        await serial(id, async () => {
            await duels().deleteOne({ _id, guestTokenHash: { $exists: true } });
            live.get(id)?.session.destroy();
            live.delete(id);
            for (const s of sockets.get(id) ?? []) s.socket.close(4404, 'No such duel');
        });
    }

    return {
        unknownCards,
        async closeStale(seriesId) {
            const at = await setOf(seriesId);
            await closeStale(seriesId, at?.set.set_name ?? null);
        },
        async closed(ids) {
            await Promise.all(ids.map((_id) => {
                const id = _id.toHexString();
                return serial(id, async () => {
                    const entry = live.get(id), watchers = [...(sockets.get(id) ?? [])];
                    const duel = entry && watchers.length ? await duels().findOne({ _id }) : null;
                    if (entry && duel) {
                        entry.session.result = { winner: null, reason: duel.reason ?? 'The duel is over', calledOff: true };
                        for (const s of watchers) send(s.socket, { type: 'state', frames: [], state: stateOf(duel, entry.session, s.team), cursor: entry.session.cursor(s.team) });
                    }
                    for (const s of watchers) s.socket.close(4404, 'No such duel');
                    live.delete(id);
                    entry?.session.destroy();
                });
            }));
        },
        async inMatch(seriesId) {
            return !!(await duels().findOne({ seriesId, kind: 'rival', status: { $in: ['pregame', 'active'] } }, { projection: { _id: 1 } }));
        },
        async onDevice(duel, team) {
            const engine = await loadEngine();
            const codes = duel.setup!.decks.flatMap((d) => [...d.main, ...d.extra]);
            await unknownCards(codes);
            return { setup: duel.setup, answers: duel.answers, engine: engineDataId(duel.engineVersion), learned: engine.learnedOf(codes), team, over: duel.status !== 'active' };
        },
        record(duel, team, { from, answers, end }) {
            const id = duel._id.toHexString();
            return serial(id, async () => {
                // The duel as it is now, with how many answers it keeps (not the answers: a long game has many).
                // And the size of those that stay (the ones before `from`).
                const size = { $cond: [{ $eq: [{ $type: '$$this' }, 'string'] }, { $strLenBytes: '$$this' }, 0] };
                const [fresh] = await duels()
                    .aggregate<Omit<DuelDoc, 'answers'> & { kept: number; keptBytes: number }>([
                        { $match: { _id: duel._id } },
                        { $set: { kept: { $size: '$answers' }, keptBytes: from ? { $sum: { $map: { input: { $slice: ['$answers', from] }, in: size } } } : { $literal: 0 } } },
                        { $unset: 'answers' },
                    ])
                    .toArray();
                if (!fresh || fresh.status !== 'active' || !fresh.setup?.onDevice || from > fresh.kept) return 'not-now' as const;
                // A duel keeps only so much (far more than a game is): it's no place to store anything else.
                const bytes = answers.reduce((sum, a) => sum + Buffer.byteLength(a), 0);
                if (from + answers.length > DUEL_MAX_ANSWERS || fresh.keptBytes + bytes > DUEL_MAX_ANSWER_BYTES) return 'too-long' as const;
                // Usually the answers carry on from the end, and are added to it. From earlier, they
                // replace what was kept from there on (a move taken back on the device).
                const kept = { _id: duel._id, status: 'active' as const, answers: { $size: fresh.kept } };
                const now = new Date();
                const stored =
                    from === fresh.kept
                        ? await duels().updateOne(kept, { $push: { answers: { $each: answers } }, $set: { updatedAt: now } })
                        : await duels().updateOne(kept, [{ $set: { answers: from ? { $concatArrays: [{ $slice: ['$answers', from] }, { $literal: answers }] } : { $literal: answers }, updatedAt: now } }]);
                if (!stored.matchedCount) return 'not-now' as const;
                const { kept: _, keptBytes: _b, ...rest } = fresh;
                Object.assign(duel, rest, { answers: [...duel.answers.slice(0, from), ...answers] });
                if (!end) return duel;
                const winner = end.winner === null ? null : ((end.winner === 'me' ? team : 1 - team) as Team);
                await finishOnDevice(duel, winner, end.reason);
                return (await duels().findOne({ _id: duel._id })) ?? duel;
            });
        },
        async create({ seriesId, userId, name, deck, deckId, against, level, duelist, games }) {
            const at = await setOf(seriesId);
            if (!at) return 'finished';
            if ((await unknownCards([...deck.main, ...deck.extra, ...deck.side])).length) return 'unknown-card';
            const rivalId = at.series.memberIds.find((m) => !m.equals(userId)) ?? null;
            if (against === 'rival' && (at.series.mode !== 'duo' || at.series.status !== 'active' || !rivalId)) return 'no-rival';
            if (against === 'rival') {
                await closeStale(seriesId, at.set.set_name);
                const problem = await recordProblem(at, userId);
                if (problem) return problem;
            }
            // The bot rival of a solo run: it opens its packs and builds its deck first, if it hasn't yet.
            let theirs: { bot: DuelPlayer; deck: Deck } | null = null;
            if (against === 'run') {
                const rival = at.series.rival && duelistById(at.series.rival.duelist);
                if (!rival) return 'no-rival';
                const problem = await recordProblem(at, userId);
                if (problem) return problem;
                await app.rivals.ready(seriesId);
                const built = await app.rivals.deckFor(at.series);
                if (!built) return 'rival-not-ready';
                await unknownCards([...built.main, ...built.extra, ...built.side]);
                // A shadow match: they play their best, and cheat.
                const power = at.series.rival!.shadow && SHADOW_POWER[rival.id];
                theirs = { bot: { userId: null, name: rival.name, deckId: built.id, bot: true, level: at.series.rival!.shadow ? 'hard' : rival.level, duelist: rival.id, ...(power ? { shadow: power } : {}) }, deck: { main: built.main, extra: built.extra, side: built.side } };
            }
            const engine = await loadEngine();
            const mode = ruleEraFor(at.set.tcg_date).id;
            const now = new Date();
            const me: DuelPlayer = { userId, name, deckId, bot: false };
            const solo = against !== 'rival';
            const doc: DuelDoc = {
                _id: new ObjectId(),
                seriesId,
                setIndex: at.setIndex,
                setName: at.set.set_name,
                kind: solo ? 'practice' : 'rival',
                status: against === 'solo' ? 'active' : 'waiting',
                openKey: theirs ? `${seriesId}:run` : solo ? `${seriesId}:${userId}:practice` : `${seriesId}:rival`,
                players: [me],
                challengerId: userId,
                mode,
                setup: null,
                engineVersion: engine.version,
                answers: [],
                winner: null,
                reason: null,
                createdAt: now,
                updatedAt: now,
            };
            if (theirs) {
                Object.assign(doc, { run: true, ...openMatch(doc._id, [me, theirs.bot], [deck, theirs.deck], games ?? 3) });
            } else if (against === 'bot' || against === 'solo') {
                const full = async () => (await duels().countDocuments({ challengerId: userId, kind: 'practice', run: { $exists: false }, status: { $in: OPEN } }, { limit: USER_OPEN_PRACTICE })) >= USER_OPEN_PRACTICE;
                if (await full()) {
                    await closeOrphans(userId);
                    if (await full()) return 'too-many';
                }
                const today = { challengerId: userId, kind: 'practice' as const, run: { $exists: false }, createdAt: { $gte: new Date(now.getTime() - GUEST_DUEL_MS) } };
                if ((await duels().countDocuments(today, { limit: USER_DAILY_PRACTICE })) >= USER_DAILY_PRACTICE) return 'too-many';
                Object.assign(doc, await practice(doc._id, me, deck, at.set.tcg_date, mode, against, level, duelist, games));
            } else {
                doc.challengerDeck = deck;
            }
            try {
                await duels().insertOne(doc);
            } catch (error) {
                if (error instanceof MongoServerError && error.code === 11000) return 'busy';
                throw error;
            }
            if (doc.status === 'active') await start(doc);
            return doc;
        },
        async createGuest({ deck, setName, against, level, duelist, games, from }) {
            const timeline = await app.catalog.timeline();
            const setIndex = timeline.findIndex((s) => s.set_name === setName);
            const set = timeline[setIndex];
            if (!set) return 'no-set';
            if ((await unknownCards([...deck.main, ...deck.extra, ...deck.side])).length) return 'unknown-card';
            // One address only has so many guest duels: started in a day, and open at once. (A kept
            // duel is tied to the address it came from for that day only: then the tie is cut.) A guest can't list theirs to close one (a token lost with its tab is gone), so
            // past that the one left alone the longest makes way.
            const guestKey = from ? hashGuestToken(from).slice(0, 32) : undefined;
            if (guestKey) {
                const dayAgo = new Date(Date.now() - GUEST_DUEL_MS);
                await duels().updateMany({ guestKey: { $exists: true }, expiresAt: { $exists: false }, updatedAt: { $lt: dayAgo } }, { $unset: { guestKey: '' } });
                if ((await duels().countDocuments({ guestKey, updatedAt: { $gte: dayAgo } }, { limit: GUEST_STORED_DUELS })) >= GUEST_STORED_DUELS) return 'too-many';
                const open = await duels().find({ guestKey, status: { $in: OPEN } }, { projection: { _id: 1 } }).sort({ updatedAt: 1 }).toArray();
                for (const old of open.slice(0, Math.max(0, open.length - (GUEST_OPEN_DUELS - 1)))) await drop(old._id);
            }
            const engine = await loadEngine();
            const mode = ruleEraFor(set.tcg_date).id;
            const token = randomBytes(24).toString('base64url');
            const me: DuelPlayer = { userId: null, name: 'Guest', deckId: null, bot: false };
            const now = new Date();
            const _id = new ObjectId();
            const doc: DuelDoc = {
                _id,
                seriesId: null,
                setIndex,
                setName: set.set_name,
                kind: 'practice',
                status: 'active',
                players: [],
                setup: null,
                ...(await practice(_id, me, deck, set.tcg_date, mode, against, level, duelist, games)),
                challengerId: null,
                guestTokenHash: hashGuestToken(token),
                ...(guestKey ? { guestKey } : {}),
                expiresAt: new Date(now.getTime() + GUEST_DUEL_MS),
                mode,
                engineVersion: engine.version,
                answers: [],
                winner: null,
                reason: null,
                createdAt: now,
                updatedAt: now,
            };
            await duels().insertOne(doc);
            if (doc.status === 'active') await start(doc);
            return { duel: doc, token };
        },
        async accept({ duel, userId, name, deck, deckId }) {
            if (duel.status !== 'waiting') return 'not-waiting';
            if (duel.challengerId?.equals(userId)) return 'not-yours';
            const at = await setOf(duel.seriesId!);
            if (at?.set.set_name !== duel.setName) {
                await closeStale(duel.seriesId!, at?.set.set_name ?? null);
                return 'not-waiting';
            }
            const problem = await recordProblem(at!, userId);
            if (problem) return problem;
            if ((await unknownCards([...deck.main, ...deck.extra, ...deck.side])).length) return 'unknown-card';
            const challengerDeck = { side: [], ...duel.challengerDeck! };
            const rival: DuelPlayer = { userId, name, deckId, bot: false };
            // The challenger takes seat 0. Rock-paper-scissors decides who chooses to go first.
            const updated = await duels().findOneAndUpdate(
                { _id: duel._id, status: 'waiting' },
                { $set: { ...openMatch(duel._id, [duel.players[0]!, rival], [challengerDeck, deck]), updatedAt: new Date() }, $unset: { challengerDeck: '' } },
                { returnDocument: 'after' },
            );
            if (!updated) return 'not-waiting';
            app.notify(duel.challengerId!, 'duel-accepted', duel.seriesId!, { from: name, duelId: duel._id.toHexString(), setName: duel.setName });
            return updated;
        },
        async decline(duel, userId) {
            if (duel.status !== 'waiting') return false;
            const res = await duels().updateOne({ _id: duel._id, status: 'waiting' }, { $set: { status: 'declined', updatedAt: new Date() }, $unset: { openKey: '' } });
            if (!res.modifiedCount) return false;
            if (!duel.challengerId!.equals(userId)) app.notify(duel.challengerId!, 'duel-declined', duel.seriesId!, { duelId: duel._id.toHexString(), setName: duel.setName });
            return true;
        },
        pregame(duel, seat, action) {
            return serial(duel._id.toHexString(), async () => {
                const fresh = await duels().findOne({ _id: duel._id });
                if (!fresh || fresh.status !== 'pregame' || !fresh.pre || !fresh.match) return 'not-now' as const;
                const pre = fresh.pre, m = fresh.match;
                if ('callOff' in action) return pregameCallOff(fresh, seat, action.callOff);
                if ('rps' in action) {
                    // One hand a round; nothing to throw once it's decided.
                    if (pre.chooser !== null || pre.rps[seat]) return 'not-now' as const;
                    pre.rps[seat] = action.rps;
                } else if ('first' in action) {
                    if (pre.chooser !== seat || pre.first !== null) return 'not-now' as const;
                    pre.first = action.first;
                } else {
                    if (pre.decks[seat]) return 'not-now' as const;
                    if (!(await sidedFrom(m.registered[seat], action.deck))) return 'bad-side' as const;
                    pre.decks[seat] = action.deck;
                }
                if (settle(fresh)) return activate(fresh);
                await duels().updateOne({ _id: fresh._id, status: 'pregame' }, { $set: { pre, updatedAt: new Date() } });
                return fresh;
            });
        },
        pregameView,
        matchView,
        forfeit(duel, seat) {
            return serial(duel._id.toHexString(), async () => {
                const fresh = await duels().findOne({ _id: duel._id });
                if (!fresh || fresh.status !== 'pregame' || !fresh.match) return;
                const winner = (1 - seat) as Seat;
                quitters.set(fresh._id.toHexString(), seat);
                const match: MatchInfo = { ...fresh.match, over: true, winner };
                await duels().updateOne(
                    { _id: fresh._id, status: 'pregame' },
                    { $set: { status: 'finished', match, winner: null, reason: `${fresh.players[seat]!.name} gave the match up`, updatedAt: new Date() }, $unset: { openKey: '', pre: '', callOffBy: '' } },
                );
                if (fresh.kind === 'rival') await recordResult(fresh, fresh.players[winner]!, fresh.players[seat]!);
                if (fresh.run) await recordRun({ ...fresh, match }, winner);
            });
        },
        find: (id) => duels().findOne({ _id: id }),
        teamOf(duel, userId, guestToken) {
            // A guest's duel: the human seat, for the right token.
            if (duel.guestTokenHash) return guestToken && hashGuestToken(guestToken) === duel.guestTokenHash ? (duel.players.findIndex((p) => !p.bot) as Team) : null;
            const i = userId ? duel.players.findIndex((p) => p.userId?.equals(userId)) : -1;
            return i === 0 || i === 1 ? i : null;
        },
        async stateFor(duel, team) {
            const { session } = await sessionOf(duel);
            return { type: 'state', frames: [], state: stateOf(duel, session, team) };
        },
        concede(duel, team, wholeMatch) {
            return serial(duel._id.toHexString(), async () => {
                if (wholeMatch) givenUp.add(duel._id.toHexString());
                quitters.set(duel._id.toHexString(), team);
                // Played on the device: nothing to play back, the surrender is booked as it stands.
                if (duel.setup?.onDevice) return finishOnDevice(duel, (1 - team) as Team, `${duel.players[team]!.name} surrendered`);
                const entry = await sessionOf(duel).catch((error: unknown) => {
                    app.log.error({ err: error, duel: duel._id }, 'duel could not be rebuilt; closing it as conceded');
                    return null;
                });
                if (entry) {
                    entry.session.concede(team);
                    return persistAndBroadcast(duel);
                }
                // A duel that can't be rebuilt can still be given up: close it where it's stored.
                const winner = (1 - team) as Team;
                await duels().updateOne(
                    { _id: duel._id, status: 'active' },
                    { $set: { status: 'finished', winner, reason: `${duel.players[team]!.name} surrendered`, updatedAt: new Date() }, $unset: { openKey: '' } },
                );
                await keepOrExpire(duel);
                if (duel.kind === 'rival') await recordResult(duel, duel.players[winner]!, duel.players[team]!);
            });
        },
        watching,
        async settled(duel) {
            if (OPEN.includes(duel.status as (typeof OPEN)[number])) return false;
            if (!duel.match || duel.match.over) return true;
            // An earlier game of a match: over when the match's last game says so.
            return !!(await duels().findOne({ 'match.id': duel.match.id, 'match.over': true }, { projection: { _id: 1 } }));
        },
        connect(duel, team, socket, after) {
            // (Closed while its duel was being looked up: its `close` has been and gone, so it would never be let go of.)
            if (socket.readyState !== socket.OPEN) return;
            const id = duel._id.toHexString();
            // (The route turns these away before the socket opens; this is for the ones that raced it.)
            if (watching(duel, team) >= DUEL_SOCKETS_PER_PLAYER) return socket.close(WS_TRY_AGAIN_LATER, 'This duel is open in too many windows');
            const charge = messageBudget(socket, DUEL_MESSAGES);
            let waiting = 0;
            const entry = { socket, team };
            const set = sockets.get(id) ?? new Set();
            sockets.set(id, set.add(entry));
            // They've seen it: a "your move" waiting for them is done with.
            toldTurn.delete(`${id}:${team}`);
            const userId = duel.players[team]?.userId;
            if (userId) app.runInBackground(async () => {
                await notificationsCollection(app.db).updateMany({ userId, type: 'duel-turn', 'payload.duelId': id, readAt: null }, { $set: { readAt: new Date() } });
            });
            const ping = setInterval(() => socket.ping(), 30_000);
            socket.on('close', () => {
                clearInterval(ping);
                set.delete(entry);
                if (!set.size) sockets.delete(id);
            });
            socket.on('message', (raw: Buffer) => {
                // (Hung up on: what was already on its way is dropped.)
                if (socket.readyState !== socket.OPEN) return;
                let parsed;
                try {
                    parsed = DuelClientMessageSchema.safeParse(JSON.parse(raw.toString()));
                } catch {
                    return void charge();
                }
                if (!parsed.success) return void charge();
                const message = parsed.data;
                if ((message.type === 'back' || message.type === 'call-off') && !charge()) return;
                if (waiting >= DUEL_MESSAGES_WAITING) return hangUp(socket);
                waiting++;
                void serial(id, async () => {
                    const { session } = await sessionOf(duel);
                    if (message.type === 'back') {
                        await takeBack(duel, team, message.seq);
                        return;
                    }
                    if (message.type === 'call-off') {
                        const alone = message.agree && session.callOffBy === team && !!endAlone(duel, session, team)?.now;
                        const outcome = session.callOff(team, message.agree, alone);
                        if (!outcome) return;
                        // The rival may not be looking: the bell tells them, and the one who asked when it's settled.
                        const other = duel.players[1 - team], me = duel.players[team]!;
                        if (other?.userId && duel.seriesId && outcome !== 'cleared') {
                            app.notify(other.userId, 'duel-call-off', duel.seriesId, { from: me.name, setName: duel.setName, duelId: id, done: outcome === 'done', ...(alone ? { alone } : {}) });
                        }
                    } else if (message.type === 'concede') {
                        quitters.set(id, team);
                        session.concede(team);
                    }
                    // (A duel keeps only so many answers: one that long is stuck, and can only be given up or called off.)
                    else if (session.answers.length >= DUEL_MAX_ANSWERS || !session.answer(team, message.seq, message.answer)) {
                        // Not this player's turn to answer, or an answer that doesn't fit: resend the truth.
                        charge();
                        send(socket, { type: 'state', frames: [], state: stateOf(duel, session, team), cursor: session.cursor(team) });
                        return;
                    }
                    await persistAndBroadcast(duel);
                }).catch(async (error: unknown) => {
                    app.log.error({ err: error, duel: id }, 'duel step failed');
                    // Never leave a player waiting on a reply that won't come: rebuild the duel from what's
                    // stored (the failed step is dropped) and send everyone the truth. If the engine
                    // itself failed on that step, the player is told the move can't be made.
                    const faulted = await recover(error).catch(() => false);
                    const dropped = live.get(id);
                    live.delete(id);
                    // (After a fault its handle belonged to the old core, which is gone.)
                    if (!faulted)
                        try {
                            dropped?.session.destroy();
                        } catch {
                            /* already broken */
                        }
                    try {
                        const { session } = await sessionOf(duel);
                        for (const s of sockets.get(id) ?? []) {
                            const state = stateOf(duel, session, s.team);
                            send(s.socket, { type: 'state', frames: [], state: faulted && s.team === team && state.prompt ? { ...state, retry: true } : state, cursor: session.cursor(s.team) });
                        }
                    } catch (rebuild) {
                        app.log.error({ err: rebuild, duel: id }, 'duel could not be rebuilt after a failed step');
                    }
                }).finally(() => waiting--);
            });
            void serial(id, async () => {
                const { session } = await sessionOf(duel);
                // The first look at a new duel plays it from the deal. A page reconnecting (a phone put
                // away mid-turn) is shown what it missed, when that's known; otherwise the board as it is.
                const missed = after ? session.framesSince(team, after) : null;
                send(socket, { type: 'state', frames: missed ?? session.framesOnConnect(team), state: stateOf(duel, session, team), cursor: session.cursor(team) });
            }).catch((error: unknown) => app.log.error({ err: error, duel: id }, 'duel connect failed'));
        },
    };
}
