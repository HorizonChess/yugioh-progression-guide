import { EventEmitter } from 'node:events';
import type { FastifyInstance } from 'fastify';
import { ObjectId } from 'mongodb';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DUEL_ANSWER_MAX_LENGTH, DUEL_MAX_ANSWERS, DUEL_MAX_ANSWER_BYTES, cardVersionAt, collectionKey, duelistById, duelistDeck, type DuelAnswer, type DuelMatchView, type DuelOnDevice, type DuelPrompt, type DuelServerMessage, type DuelState } from '@ygo/shared';
import { cardSetsCollection, cardsCollection } from '../src/cards/sync';
import { engineDataAvailable, loadEngine } from '../src/duel/engine';
import { DUEL_SOCKETS_PER_PLAYER, GUEST_OPEN_DUELS, GUEST_KEPT_BYTES, GUEST_STORED_DUELS, USER_DAILY_PRACTICE, decode, encode } from '../src/duel/hub';
import { DuelSession, type DuelSetup, type Team } from '@ygo/duel/session';
import { packSessions } from '../src/game/packs';
import { seriesCollection, seriesPlayersCollection } from '../src/game/series';
import { startMongo, testApp } from './helpers';
import type { AnswersReply, DuelLookReply, DuelRecordReply, DuelReply, ErrorReply, GuestDuelReply, InviteCodeReply, NewSeriesReply, NotificationsReply, OpenDuelsReply, PracticeRecordReply, PregameReply, ReportReply, SeriesReply, PushMessage } from './replies';
import type { DuelDoc, Seat } from '../src/duel/hub';

let mongo: MongoMemoryReplSet;
let app: FastifyInstance;

const TIMELINE = ['Legend of Blue Eyes White Dragon', 'Metal Raiders'];
const CARDS: [number, string, string, number][] = [
    [89631139, 'Blue-Eyes White Dragon', 'Normal Monster', 3], [46986414, 'Dark Magician', 'Normal Monster', 3], [74677422, 'Red-Eyes B. Dragon', 'Normal Monster', 3],
    [6368038, 'Gaia The Fierce Knight', 'Normal Monster', 3], [91152256, 'Celtic Guardian', 'Normal Monster', 3], [76184692, 'Hitotsu-Me Giant', 'Normal Monster', 3],
    [90357090, 'Silver Fang', 'Normal Monster', 3], [15025844, 'Mystical Elf', 'Normal Monster', 3], [54652250, 'Man-Eater Bug', 'Flip Effect Monster', 3],
    [66788016, 'Fissure', 'Spell Card', 2], [83764718, 'Monster Reborn', 'Spell Card', 1], [53129443, 'Dark Hole', 'Spell Card', 1],
    [59197169, 'Yami', 'Spell Card', 2], [4206964, 'Trap Hole', 'Trap Card', 3], [17814387, 'Reinforcements', 'Trap Card', 3], [50045299, 'Dragon Capture Jar', 'Trap Card', 2],
    [26202165, 'Sangan', 'Effect Monster', 3], [5318639, 'Mystical Space Typhoon', 'Spell Card', 3],
];
// 40 cards: everything above, as many copies as listed, minus a few to land on 40.
const DECK = [26202165, ...CARDS.flatMap(([id, , , n]) => Array<number>(n).fill(id)).slice(0, 39)];

beforeAll(async () => {
    mongo = await startMongo();
});
afterAll(async () => {
    await mongo.stop();
});
/** What reached the players' devices as push notifications: whose device, and the message. */
let pushed: { endpoint: string; message: PushMessage }[] = [];
beforeEach(async () => {
    pushed = [];
    app = await appWithCards();
});
afterEach(async () => {
    await app.close();
});

/** The API, with the sets and cards the duels here play. */
async function appWithCards(env: Record<string, string> = {}) {
    const { app } = await testApp(mongo, env, { pushDelivery: async (device, body) => void pushed.push({ endpoint: device.endpoint, message: JSON.parse(body) as PushMessage }) });
    await cardSetsCollection(app.db).insertMany(TIMELINE.map((set_name, i) => ({ _id: set_name, set_name, set_code: `S${i}`, num_of_cards: 100, tcg_date: `2002-0${i + 3}-08` })));
    await cardsCollection(app.db).insertMany(CARDS.map(([id, name, type]) => ({
        _id: id, id, name, type, frameType: type.startsWith('Spell') ? 'spell' : type.startsWith('Trap') ? 'trap' : 'normal', desc: '', race: 'Warrior',
        card_sets: [{ set_name: TIMELINE[0]!, set_code: 'LOB-EN001', set_rarity: 'Common', set_rarity_code: '', set_price: '0' }], card_images: [],
    })) as never);
    return app;
}

async function player(name: string) {
    const res = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: `${name.toLowerCase()}@example.com`, password: 'heart of the cards', duelistName: name } });
    const cookie = `sid=${res.cookies.find((c) => c.name === 'sid')!.value}`;
    const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    return { name, cookie, call };
}
type Player = Awaited<ReturnType<typeof player>>;

/** Gives the player the deck's cards and saves the deck as "main". */
async function withDeck(p: Player, seriesId: string) {
    const user = await app.db.collection('users').findOne({ duelistName: p.name });
    const collection = Object.fromEntries(CARDS.map(([id]) => [collectionKey(id, 'LOB-EN001', 'Common'), 3]));
    await seriesPlayersCollection(app.db).updateOne({ seriesId: new ObjectId(seriesId), userId: user!._id }, { $set: { collection } });
    const saved = await p.call('PUT', `/api/series/${seriesId}/decks/main`, { name: 'Main', mainDeck: DECK, extraDeck: [], sideDeck: [] });
    expect(saved.statusCode).toBe(200);
    return user!._id;
}

/** A plain human: summons and attacks when offered, otherwise takes the first legal choice. */
function humanAnswer(p: DuelPrompt): DuelAnswer {
    switch (p.kind) {
        case 'actions': {
            const act = p.actions.find((a) => a.verb === 'summon' || a.verb.startsWith('attack'));
            return { kind: 'choice', id: act ? act.id : (p.next.find((n) => n.to === 'BP') ?? p.next.find((n) => n.to === 'EP') ?? p.next[0])!.id };
        }
        case 'chain': return { kind: 'choice', id: p.pass ?? p.options[0]!.id };
        case 'cards':
            if (p.step) return p.step.canFinish && p.step.chosen.length >= p.min ? { kind: 'done' } : { kind: 'choice', id: p.cards[0]!.id };
            return { kind: 'many', ids: p.cards.slice(0, Math.max(p.min, 1)).map((c) => c.id) };
        case 'yesno': return { kind: 'choice', id: 1 };
        case 'declare': return { kind: 'many', ids: p.options.slice(0, p.count).map((o) => o.id) };
        case 'card-name': return { kind: 'name', name: 'Dark Magician' };
        case 'place': return { kind: 'many', ids: p.zones.slice(0, p.count).map((z) => z.id) };
        default: return { kind: 'choice', id: p.options[0]!.id };
    }
}


/** A practice game, as the page's worker plays it on the device: the duel rebuilt from the answers kept, the bot's moves made. */
async function onDevice(duelId: string, headers: Headers) {
    const look = await lookAt(duelId, headers);
    expect(look.state).toBeNull();
    const device = look.device as DuelOnDevice;
    const engine = await loadEngine();
    for (const [code, base] of Object.entries(device.learned)) engine.learnAs(Number(code), base);
    const session = new DuelSession(engine, device.setup as DuelSetup);
    session.start(device.answers.map(decode));
    return { session, team: device.team as Team, kept: device.answers.length, match: look.match as DuelMatchView | undefined };
}
/** A practice game's state now, as the device shows it. */
async function deviceState(duelId: string, headers: Headers): Promise<DuelState> {
    const { session, team, match } = await onDevice(duelId, headers);
    const state = session.state(team, duelId);
    session.destroy();
    return { ...state, ...(match ? { match } : {}) };
}

/** Plays a practice game on the device, its answers sent to the server as they're given and its result at the end (or after `moves` answers). */
async function playOnDevice(duelId: string, headers: Headers, moves = Infinity) {
    const { session, team, kept, match } = await onDevice(duelId, headers);
    let sent = kept, frames = session.framesOnConnect(team).length, answered = 0;
    const upload = async (end?: object) => {
        const res = await app.inject({ method: 'POST', url: `/api/duels/${duelId}/answers`, headers, payload: { from: sent, answers: session.answers.slice(sent).map(encode), ...(end ? { end } : {}) } });
        expect(res.statusCode).toBe(200);
        sent = session.answers.length;
        return res.json<AnswersReply>();
    };
    try {
        for (let i = 0; i < 5000; i++) {
            const state = session.state(team, duelId);
            if (state.result) return { ...state, frames, match: (await upload({ winner: state.result.winner, reason: state.result.reason })).match };
            if (answered >= moves) return { ...state, frames, match: (await upload()).match ?? match };
            answered++;
            expect(session.answer(team, state.seq, humanAnswer(state.prompt!))).toBe(true);
            frames += session.takeFrames(team).length;
            await upload();
        }
        throw new Error('the game never ended');
    } finally {
        session.destroy();
    }
}

/** Plays it as one of the practice games begun before games moved to the device: on the server. */
const onServer = (duelId: string) => app.db.collection('duels').updateOne({ _id: new ObjectId(duelId) }, { $unset: { 'setup.onDevice': '' } });

/**
 * Plays a duel until it's over (or after `moves` answers), answering every question: a practice
 * game on the device, anything else over its socket. Resolves with the last state.
 */
async function play(p: Pick<Player, 'name'> & { cookie?: string }, duelId: string, token?: string, moves = Infinity): Promise<DuelState & { frames: number }> {
    const headers: Headers = p.cookie ? { cookie: p.cookie } : { 'x-duel-token': token! };
    if ((await lookAt(duelId, headers)).device) return playOnDevice(duelId, headers, moves);
    // The injected upgrade has no socket of its own; the rate limiter needs an address.
    const url = `/api/duels/${duelId}/live${token ? `?token=${token}` : ''}`;
    const socket = await app.injectWS(url, { headers: p.cookie ? { cookie: p.cookie } : {}, socket: { remoteAddress: '127.0.0.1' } } as never);
    return new Promise<DuelServerMessage['state'] & { frames: number }>((resolve, reject) => {
        let frames = 0, answered = 0;
        const timer = setTimeout(() => reject(new Error(`${p.name}: the duel never ended`)), 25_000);
        socket.on('message', (raw: Buffer) => {
            const msg = JSON.parse(raw.toString()) as DuelServerMessage;
            frames += msg.frames.length;
            const { state } = msg;
            if (state.result || (answered >= moves && state.prompt)) {
                clearTimeout(timer);
                socket.terminate();
                return resolve({ ...state, frames });
            }
            if (state.prompt) {
                answered++;
                socket.send(JSON.stringify({ type: 'answer', seq: state.seq, answer: humanAnswer(state.prompt) }));
            }
        });
    });
}

type Headers = Record<string, string>;
const lookAt = async (duelId: string, headers: Headers) => (await app.inject({ method: 'GET', url: `/api/duels/${duelId}`, headers })).json<DuelLookReply>();
const pregame = (duelId: string, headers: Headers, payload: object) => app.inject({ method: 'POST', url: `/api/duels/${duelId}/pregame`, headers, payload });

/**
 * Takes a game of a match through its pregame, each player doing what's asked of them: a hand
 * (the first player rock, the second scissors, so two players never tie), going first when it's
 * theirs to choose, and their deck as it stands when there's side decking. Returns who chose.
 */
async function ready(duelId: string, players: Headers[]) {
    let chooser: { player: number; why: string } | null = null;
    for (let round = 0; round < 60; round++) {
        let waiting = false;
        for (const [i, headers] of players.entries()) {
            const { duel, pregame: view } = await lookAt(duelId, headers);
            if (duel.status !== 'pregame') continue;
            waiting = true;
            if (view!.rps && !view!.rps.mine) await pregame(duelId, headers, { rps: i === 0 ? 'rock' : 'scissors' });
            else if (view!.chooser?.side === 'me' && !view!.chooser.chosen) {
                chooser = { player: i, why: view!.chooser.why };
                await pregame(duelId, headers, { first: true });
            } else if (view!.siding && !view!.siding.done) await pregame(duelId, headers, { deck: view!.siding.deck });
        }
        if (!waiting) return chooser;
    }
    throw new Error('the pregame never finished');
}

/** Plays a whole match: each game's pregame, then the game, until the match is decided. Returns the last states and the games' ids. */
async function playMatch(players: (Pick<Player, 'name'> & { cookie?: string; token?: string })[], firstId: string) {
    const headers = players.map((p): Headers => (p.cookie ? { cookie: p.cookie } : { 'x-duel-token': p.token! }));
    const games: string[] = [];
    for (let id = firstId; ; ) {
        games.push(id);
        await ready(id, headers);
        const ends = await Promise.all(players.map((p) => play(p, id, p.token)));
        if (!ends[0]!.match || ends[0]!.match.over) return { ends, games };
        id = ends[0]!.match.next!;
    }
}

describe.skipIf(!engineDataAvailable())('duels', () => {
    it('plays a practice match against the bot on the device, the server only keeping its answers', async () => {
        const yugi = await player('Yugi');
        const id = (await yugi.call('POST', '/api/series', { name: 'Solo', mode: 'solo', startSetIndex: 0, packsPerSet: 12 })).json<NewSeriesReply>().series.id;
        await withDeck(yugi, id);

        const started = await yugi.call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'bot' });
        expect(started.statusCode).toBe(201);
        const duel = started.json<DuelReply>().duel;
        // Against the bot it's a match: it opens on rock-paper-scissors.
        expect(duel).toMatchObject({ kind: 'practice', status: 'pregame', mode: 'MR1', setName: TIMELINE[0], match: { game: 1, wins: [0, 0] } });
        // One practice duel at a time.
        expect((await yugi.call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'bot' })).statusCode).toBe(409);
        await ready(duel.id, [{ cookie: yugi.cookie }]);

        // The game is played on the device: the server sends what it takes, not a board.
        const state = await deviceState(duel.id, { cookie: yugi.cookie });
        expect(state.rival).toEqual({ name: 'Practice Bot', bot: true });
        expect(state.view.me.deck + state.view.me.hand.length).toBe(40 - (state.view.me.monsters.filter(Boolean).length + state.view.me.spells.filter(Boolean).length + state.view.me.grave.length));

        const { ends, games } = await playMatch([yugi], duel.id);
        const end = ends[0]!;
        expect(end.result).not.toBeNull();
        expect(end.frames).toBeGreaterThan(5);
        // Best of 3: two or three games, and whoever is ahead at the end has the match.
        expect(games.length).toBeGreaterThanOrEqual(2);
        expect(games.length).toBeLessThanOrEqual(3);
        expect(end.match).toMatchObject({ game: games.length, over: true });
        expect(end.match!.score[0] + end.match!.score[1]).toBeLessThanOrEqual(3);
        expect(end.match!.winner).toBe(end.match!.score[0] === end.match!.score[1] ? null : end.match!.score[0] > end.match!.score[1] ? 'me' : 'opp');
        const stored = await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(duel.id) });
        expect(stored).toMatchObject({ status: 'finished' });
        expect(stored!.answers.length).toBeGreaterThan(20);
        // What each side showed in game 1 is kept with the match, for the bot's side decking: game 1
        // played again from its answers (it was played on the device), and only cards of that side's own deck.
        const game2 = await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(games[1]!) });
        const shown = game2!.match!.shown as [number[], number[]];
        for (const team of [0, 1] as const) {
            const seat = stored!.seats![team] as 0 | 1;
            expect(shown[seat].length).toBeGreaterThan(0);
            const own = [...stored!.setup!.decks[team].main, ...stored!.setup!.decks[team].extra];
            expect(shown[seat].filter((c) => !own.includes(c))).toEqual([]);
        }
        // No game is left open, so a new practice match can start.
        expect(await app.db.collection('duels').countDocuments({ openKey: { $exists: true } })).toBe(0);
        // A 2002 series plays Sangan as first printed (its errata came in 2016), and shows it as the player's own Sangan.
        const sangan = cardVersionAt('Sangan', '2002-03-08')!;
        expect(stored!.setup!.decks[0].main).toContain(sangan.code);
        expect(stored!.setup!.decks[0].main).not.toContain(26202165);
        expect(stored!.setup!.shown).toMatchObject({ [sangan.code]: 26202165 });
        // Reinforcements has a 2005 GOAT version, which a 2002 set plays too.
        expect(Object.values(stored!.setup!.shown!)).toContain(17814387);
        // Practice records nothing on the series; the match goes on your record against the bots.
        expect((await seriesCollection(app.db).findOne({ _id: new ObjectId(id) }))!.matchHistory).toEqual([]);
        const won = end.match!.winner;
        expect((await yugi.call('GET', '/api/duels/practice/record')).json<PracticeRecordReply>().record).toEqual({ bot: { won: won === 'me' ? 1 : 0, lost: won === 'opp' ? 1 : 0, drawn: won === null ? 1 : 0 } });
        // The last game's summary says who won the match (by `players`).
        const last = (await lookAt(games.at(-1)!, { cookie: yugi.cookie })).duel;
        expect(last.match!.winner).toBe(won === null ? null : last.players.findIndex((p: { bot: boolean }) => p.bot === (won === 'opp')));
    });

    it('plays a single game against the bot when asked: the match is decided by that one game', async () => {
        const body = { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'bot', games: 1 };
        // Only against the bot: solo is one game anyway, and a match has 1 or 3 games.
        expect((await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { ...body, against: 'solo' } })).statusCode).toBe(400);
        expect((await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { ...body, games: 2 } })).statusCode).toBe(400);
        const started = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: body });
        expect(started.statusCode).toBe(201);
        const { duel, token } = started.json<GuestDuelReply>();
        expect(duel).toMatchObject({ status: 'pregame', match: { game: 1, games: 1, wins: [0, 0] } });
        expect((await lookAt(duel.id, { 'x-duel-token': token })).pregame).toMatchObject({ game: 1, games: 1 });

        const { ends, games } = await playMatch([{ name: 'Guest', token }], duel.id);
        expect(games).toHaveLength(1);
        const end = ends[0]!;
        expect(end.match).toMatchObject({ game: 1, games: 1, over: true });
        expect(end.match!.next).toBeUndefined();
        // The game's winner is the match's.
        expect(end.match!.winner).toBe(end.result!.winner);
    });

    it('lets a guest practice solo: the duel opens only with its token, and the opponent never plays', async () => {
        const started = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'solo' } });
        expect(started.statusCode).toBe(201);
        const { duel, token } = started.json<GuestDuelReply>();
        expect(duel).toMatchObject({ kind: 'practice', status: 'active', mode: 'MR1', guest: true, seriesId: null });

        // Without the token (or with another), it's no one's duel.
        expect((await app.inject({ method: 'GET', url: `/api/duels/${duel.id}` })).statusCode).toBe(404);
        expect((await app.inject({ method: 'GET', url: `/api/duels/${duel.id}`, headers: { 'x-duel-token': 'nope' } })).statusCode).toBe(404);
        const state = await deviceState(duel.id, { 'x-duel-token': token });
        expect(state.rival).toEqual({ name: 'Solo Practice', bot: true, solo: true });

        const end = await play({ name: 'Guest' }, duel.id, token);
        // The opponent only passes, so the guest's attacks win it.
        expect(end.result).toMatchObject({ winner: 'me' });
        expect(end.view.opp.monsters.every((m) => m === null)).toBe(true);
        const stored = await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(duel.id) });
        expect(stored).toMatchObject({ status: 'finished', seriesId: null });
        // A finished guest duel is kept (the bots learn from played games): it no longer goes after
        // a day, as an unfinished one does. The token itself is never stored.
        expect(stored!.expiresAt).toBeUndefined();
        const open = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'solo' } });
        const left = await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(open.json<GuestDuelReply>().duel.id) });
        expect(left!.expiresAt!.getTime()).toBeGreaterThan(Date.now());
        expect(JSON.stringify(stored)).not.toContain(token);
    });

    it('keeps a device game\'s answers: added at the end, replaced from where a move was taken back, never past the end', async () => {
        const started = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'solo' } });
        const { duel, token } = started.json<GuestDuelReply>();
        const headers = { 'x-duel-token': token };
        const send = (from: number, answers: string[]) => app.inject({ method: 'POST', url: `/api/duels/${duel.id}/answers`, headers, payload: { from, answers } });
        const kept = async () => (await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(duel.id) }))!.answers;
        await playOnDevice(duel.id, headers, 6);
        const six = await kept();
        expect(six.length).toBeGreaterThanOrEqual(6);

        // Past the end: refused, nothing kept changes.
        expect((await send(six.length + 1, [six[0]!])).statusCode).toBe(409);
        expect(await kept()).toEqual(six);
        // From the end: added.
        expect((await send(six.length, [])).statusCode).toBe(200);
        expect(await kept()).toEqual(six);
        // From earlier (taken back on the device): what was kept from there is replaced.
        expect((await send(2, [six[3]!, six[2]!])).statusCode).toBe(200);
        expect(await kept()).toEqual([six[0], six[1], six[3], six[2]]);
        // From the start.
        expect((await send(0, six.slice(0, 3))).statusCode).toBe(200);
        expect(await kept()).toEqual(six.slice(0, 3));
        expect((await send(3, six.slice(3))).statusCode).toBe(200);
        expect(await kept()).toEqual(six);
    });

    it("plays practice games on the server while the engine data isn't uploaded for browsers", async () => {
        await app.close();
        // (Nothing answers there: as if the upload never happened.)
        app = await appWithCards({ IMAGE_HOST: 'http://127.0.0.1:9' });
        const started = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'solo' } });
        expect(started.statusCode).toBe(201);
        const { duel, token } = started.json<GuestDuelReply>();
        const look = await lookAt(duel.id, { 'x-duel-token': token });
        expect(look.device).toBeUndefined();
        expect(look.state).toMatchObject({ rival: { name: 'Solo Practice' } });
    });

    it('takes back a summon while its zone is being chosen', async () => {
        const started = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'solo' } });
        const { duel, token } = started.json<GuestDuelReply>();
        await onServer(duel.id);
        const socket = await app.injectWS(`/api/duels/${duel.id}/live?token=${token}`, { socket: { remoteAddress: '127.0.0.1' } } as never);
        const steps: string[] = [];
        const done = new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`no take-back: ${steps.join(', ')}`)), 15_000);
            let stage: 'summon' | 'place' | 'back' = 'summon', before: string | undefined;
            socket.on('message', (raw: Buffer) => {
                void (async () => {
                    const { state } = JSON.parse(raw.toString()) as DuelServerMessage;
                    const p = state.prompt;
                    if (!p) return;
                    steps.push(p.kind);
                    if (stage === 'back') {
                        // Back where it was: the same monster can be summoned again, and nothing is on the field.
                        expect(p.kind === 'actions' && p.actions.some((a) => a.verb === 'summon' && a.uid === before)).toBe(true);
                        expect(state.view.me.monsters.every((m) => m === null)).toBe(true);
                        clearTimeout(timer);
                        socket.terminate();
                        return resolve();
                    }
                    if (stage === 'place' && p.kind === 'place') {
                        expect(p.back).toBe(true);
                        stage = 'back';
                        return socket.send(JSON.stringify({ type: 'back', seq: state.seq }));
                    }
                    const summon = p.kind === 'actions' ? p.actions.find((a) => a.verb === 'summon') : undefined;
                    if (stage === 'summon' && summon) {
                        before = summon.uid;
                        stage = 'place';
                        return socket.send(JSON.stringify({ type: 'answer', seq: state.seq, answer: { kind: 'choice', id: summon.id } }));
                    }
                    socket.send(JSON.stringify({ type: 'answer', seq: state.seq, answer: humanAnswer(p) }));
                })().catch(reject);
            });
        });
        await done;
    });

    it('shows every window a player has the duel open in what happened, not just the first', async () => {
        const started = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'solo' } });
        const { duel, token } = started.json<GuestDuelReply>();
        await onServer(duel.id);
        const open = async () => {
            const got: Extract<DuelServerMessage, { type: 'state' }>[] = [];
            const socket = await app.injectWS(`/api/duels/${duel.id}/live?token=${token}`, { socket: { remoteAddress: '127.0.0.1' } } as never);
            socket.on('message', (raw: Buffer) => {
                const m = JSON.parse(raw.toString()) as DuelServerMessage;
                if (m.type === 'state') got.push(m);
            });
            await vi.waitFor(() => expect(got.length).toBeGreaterThan(0), { timeout: 10_000 });
            return { socket, got };
        };
        const first = await open(), second = await open();
        // A few moves from the first window: each window is told of each.
        for (let i = 0; i < 4; i++) {
            const { state } = first.got.at(-1)!;
            const seen = [first.got.length, second.got.length];
            first.socket.send(JSON.stringify({ type: 'answer', seq: state.seq, answer: humanAnswer(state.prompt!) }));
            await vi.waitFor(() => expect([first.got.length, second.got.length]).toEqual(seen.map((n) => n + 1)), { timeout: 10_000 });
            expect(second.got.at(-1)!.frames).toEqual(first.got.at(-1)!.frames);
        }
        expect(first.got.slice(1).some((m) => m.frames.length > 0)).toBe(true);
        first.socket.terminate();
        second.socket.terminate();
    });

    it('forgets a window that closed before the server had found its duel', async () => {
        const started = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'solo' } });
        const stored = (await app.duels.find(new ObjectId(started.json<GuestDuelReply>().duel.id)))!;
        // Its `close` has come and gone by the time it's connected.
        const gone = Object.assign(new EventEmitter(), { OPEN: 1, readyState: 3, ping() {}, send() {}, close() {}, terminate() {} });
        app.duels.connect(stored, 0, gone as never);
        expect(app.duels.watching(stored, 0)).toBe(0);
    });

    it('picks a duel up again after a restart, the answers the server gave by itself included', async () => {
        // Several duels, so some open with questions the server or the bot answers before your first move.
        for (let n = 0; n < 4; n++) {
            const started = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'bot' } });
            const { duel, token } = started.json<GuestDuelReply>();
            await ready(duel.id, [{ 'x-duel-token': token }]);
            await onServer(duel.id);
            await play({ name: 'Guest' }, duel.id, token, 6);
            // A restart: a fresh server on the same database rebuilds the duel from storage.
            const db = app.db.databaseName;
            await app.close();
            ({ app } = await testApp(mongo, { MONGODB_DB: db }));
            const look = (await app.inject({ method: 'GET', url: `/api/duels/${duel.id}`, headers: { 'x-duel-token': token } })).json<DuelLookReply>();
            expect(look.broken).toBeUndefined();
            expect(look.state?.view).toBeTruthy();
            await app.inject({ method: 'POST', url: `/api/duels/${duel.id}/concede`, headers: { 'x-duel-token': token } });
        }
    });

    it('starts a new engine when the engine itself fails, and the duel goes on from what was stored', async () => {
        const started = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'bot' } });
        const { duel, token } = started.json<GuestDuelReply>();
        await ready(duel.id, [{ 'x-duel-token': token }]);
        await onServer(duel.id);
        await play({ name: 'Guest' }, duel.id, token, 4);
        const before = (await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(duel.id) }))!.answers.length;
        // The engine faults on the next step (as it does when its stack runs out), for every duel on it.
        const engine = await loadEngine();
        const broken = engine.core;
        broken.duelProcess = () => {
            throw new WebAssembly.RuntimeError('memory access out of bounds');
        };
        const socket = await app.injectWS(`/api/duels/${duel.id}/live?token=${token}`, { socket: { remoteAddress: '127.0.0.1' } } as never);
        const retried = await new Promise<DuelServerMessage['state']>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('no reply after the engine failed')), 15_000);
            let sent = false;
            socket.on('message', (raw: Buffer) => {
                const { state } = JSON.parse(raw.toString()) as DuelServerMessage;
                if (!sent && state.prompt) {
                    sent = true;
                    return socket.send(JSON.stringify({ type: 'answer', seq: state.seq, answer: humanAnswer(state.prompt) }));
                }
                if (sent) {
                    clearTimeout(timer);
                    socket.terminate();
                    resolve(state);
                }
            });
        });
        // The move wasn't made: the same question again, marked as refused, on a new engine.
        expect(retried.retry).toBe(true);
        expect(retried.prompt).not.toBeNull();
        expect(engine.core).not.toBe(broken);
        expect((await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(duel.id) }))!.answers.length).toBe(before);
        // And the duel plays to its end.
        const end = await play({ name: 'Guest' }, duel.id, token);
        expect(end.result).not.toBeNull();
    });

    it('can always give up a duel, even one that can no longer be rebuilt', async () => {
        const started = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'bot' } });
        const { duel, token } = started.json<GuestDuelReply>();
        await ready(duel.id, [{ 'x-duel-token': token }]);
        await onServer(duel.id);
        // A stored copy whose answers no longer fit the duel (as when the rules changed under it).
        const original = await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(duel.id) });
        const broken = { ...original!, _id: new ObjectId(), openKey: `broken:${duel.id}`, answers: Array<object>(30).fill({ t: 'bogus' }) };
        await app.db.collection('duels').insertOne(broken);
        // Opening it says why it can't go on (no bare server error), and offers no board.
        const look = await app.inject({ method: 'GET', url: `/api/duels/${broken._id.toHexString()}`, headers: { 'x-duel-token': token } });
        expect(look.statusCode).toBe(200);
        expect(look.json<DuelLookReply>()).toMatchObject({ state: null, broken: expect.any(String) as string });
        // Its record can be downloaded by a player in it, to replay it and find the fault.
        const record = await app.inject({ method: 'GET', url: `/api/duels/${broken._id.toHexString()}/record`, headers: { 'x-duel-token': token } });
        expect(record.json<DuelRecordReply>()).toMatchObject({ setup: { seed: expect.any(Array) as unknown[] }, answers: expect.any(Array) as unknown[] });
        expect(record.json<DuelRecordReply>().answers).toHaveLength(30);
        expect((await app.inject({ method: 'GET', url: `/api/duels/${broken._id.toHexString()}/record` })).statusCode).toBeGreaterThanOrEqual(400);
        const res = await app.inject({ method: 'POST', url: `/api/duels/${broken._id.toHexString()}/concede`, headers: { 'x-duel-token': token } });
        expect(res.statusCode).toBeLessThan(300);
        const stored = await app.db.collection('duels').findOne<DuelDoc>({ _id: broken._id });
        // Seats are drawn at random: the bot's seat wins.
        const botSeat = original!.players.findIndex((p) => p.bot);
        expect(stored).toMatchObject({ status: 'finished', winner: botSeat, reason: 'Guest surrendered' });
        expect(stored!.openKey).toBeUndefined();
    });

    it('keeps only so many guest duels open from one address: the one left alone the longest makes way', async () => {
        const start = async () => (await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'solo' } })).json<GuestDuelReply>();
        const open = [];
        for (let i = 0; i < GUEST_OPEN_DUELS; i++) open.push(await start());
        // The first is played on (so it's no longer the one left alone the longest); the second isn't.
        await playOnDevice(open[0]!.duel.id, { 'x-duel-token': open[0]!.token }, 2);
        const sixth = await start();
        const there = async (d: { duel: { id: string }; token: string }) => (await app.inject({ method: 'GET', url: `/api/duels/${d.duel.id}`, headers: { 'x-duel-token': d.token } })).statusCode;
        expect(await there(open[1]!)).toBe(404);
        for (const d of [open[0]!, open[2]!, open[3]!, open[4]!, sixth]) expect(await there(d)).toBe(200);
        expect(await app.db.collection('duels').countDocuments({ status: 'active' })).toBe(GUEST_OPEN_DUELS);
        // The address itself isn't stored, only a hash of it.
        expect(JSON.stringify(await app.db.collection('duels').findOne<DuelDoc>())).not.toContain('127.0.0.1');

        // A finished one doesn't count as open: nothing makes way for the next.
        await app.inject({ method: 'POST', url: `/api/duels/${sixth.duel.id}/concede`, headers: { 'x-duel-token': sixth.token } });
        await start();
        for (const d of [open[0]!, open[2]!, open[3]!, open[4]!, sixth]) expect(await there(d)).toBe(200);

        // And an address has only so many kept at all (they go after a day).
        const one = await app.db.collection('duels').findOne<DuelDoc>({ status: 'finished' });
        await app.db.collection('duels').insertMany(Array.from({ length: GUEST_STORED_DUELS }, () => ({ ...one!, _id: new ObjectId() })));
        const refused = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'solo' } });
        expect(refused.statusCode).toBe(409);
        expect(refused.json<ErrorReply>().error).toMatch(/Too many/);
    });

    it('keeps only so much of a device game: so many answers, of such a size, in uploads of such a size', async () => {
        const started = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'solo' } });
        const { duel, token } = started.json<GuestDuelReply>();
        const headers = { 'x-duel-token': token };
        const send = (from: number, answers: string[]) => app.inject({ method: 'POST', url: `/api/duels/${duel.id}/answers`, headers, payload: { from, answers } });
        const keep = (answers: string[]) => app.db.collection('duels').updateOne({ _id: new ObjectId(duel.id) }, { $set: { answers } });
        const kept = async () => ((await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(duel.id) }))!.answers).length;

        // One answer is short, and one upload small.
        expect((await send(0, ['x'.repeat(DUEL_ANSWER_MAX_LENGTH + 1)])).statusCode).toBe(400);
        expect((await send(0, Array<string>(300).fill('x'.repeat(DUEL_ANSWER_MAX_LENGTH)))).statusCode).toBe(413);
        expect(await kept()).toBe(0);

        // As many answers as a duel keeps: not one more, though one can still be replaced.
        await keep(Array<string>(DUEL_MAX_ANSWERS).fill('{}'));
        expect((await send(DUEL_MAX_ANSWERS, ['{}'])).statusCode).toBe(413);
        expect((await send(DUEL_MAX_ANSWERS - 1, ['{}', '{}'])).statusCode).toBe(413);
        expect((await send(DUEL_MAX_ANSWERS - 1, ['[]'])).statusCode).toBe(200);
        expect(await kept()).toBe(DUEL_MAX_ANSWERS);

        // As much as a duel keeps, by size: what's sent counts with what stays, not with what it replaces.
        const big = 'x'.repeat(DUEL_ANSWER_MAX_LENGTH), n = DUEL_MAX_ANSWER_BYTES / DUEL_ANSWER_MAX_LENGTH;
        await keep(Array<string>(n).fill(big));
        expect((await send(n, ['y'])).statusCode).toBe(413);
        expect((await send(n - 1, [big, 'y'])).statusCode).toBe(413);
        expect((await send(n - 1, [big])).statusCode).toBe(200);
        expect((await send(n - 2, ['y', 'y'])).statusCode).toBe(200);
        expect(await kept()).toBe(n);
    });

    it('opens only so many live sockets for one player on a duel, and hangs up on a flood of messages', async () => {
        const started = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'solo' } });
        const { duel, token } = started.json<GuestDuelReply>();
        await onServer(duel.id);
        const connect = () => app.injectWS(`/api/duels/${duel.id}/live?token=${token}`, { socket: { remoteAddress: '127.0.0.1' } } as never);
        const sockets: Awaited<ReturnType<typeof connect>>[] = [];
        for (let i = 0; i < DUEL_SOCKETS_PER_PLAYER; i++) sockets.push(await connect());
        const stored = (await app.duels.find(new ObjectId(duel.id)))!;
        const watchers = () => app.duels.watching(stored, 0) + app.duels.watching(stored, 1);
        // (A socket is open a moment before the server has counted it.)
        await vi.waitFor(() => expect(watchers()).toBe(DUEL_SOCKETS_PER_PLAYER));
        // One too many is refused before it opens (so the page backs off rather than knocking every second).
        await expect(connect()).rejects.toThrow(/429/);
        // A window closed makes room for another.
        sockets[0]!.terminate();
        await vi.waitFor(() => expect(watchers()).toBe(DUEL_SOCKETS_PER_PLAYER - 1));
        /** A socket on the duel, once the board has come down it (the server is listening by then). */
        const shown = async () => {
            const socket = await connect();
            await new Promise((resolve) => socket.once('message', resolve));
            return socket;
        };
        const flooder = await shown();

        // Far more nonsense at once than a page ever sends: the socket is closed on it.
        const hungUp = new Promise<number>((resolve) => flooder.once('close', (code: number) => resolve(code)));
        for (let i = 0; i < 200; i++) flooder.send('{"type":"nonsense"}');
        expect(await hungUp).toBe(1008);
        // So is one that piles up answers without waiting for the board (none of them to the question asked).
        // (Its place is free once the server has let go of it: a moment after hanging up.)
        await vi.waitFor(() => expect(watchers()).toBe(DUEL_SOCKETS_PER_PLAYER - 1), { timeout: 5000 });
        const piler = await shown();
        const piledUp = new Promise<number>((resolve) => piler.once('close', (code: number) => resolve(code)));
        for (let i = 0; i < 200; i++) piler.send(JSON.stringify({ type: 'answer', seq: 9999, answer: { kind: 'choice', id: 0 } }));
        expect(await piledUp).toBe(1008);
        // The others (the same player's, well-behaved) are still on.
        expect(sockets[1]!.readyState).toBe(sockets[1]!.OPEN);
        for (const s of sockets) s.terminate();
    });

    it("keeps a rival duel's record (both decks, the seed) to itself until the match is over", async () => {
        const yami = await player('Yami');
        const kaiba = await player('Kaiba');
        const id = (await yami.call('POST', '/api/series', { name: 'Battle City', mode: 'duo', startSetIndex: 0, packsPerSet: 12 })).json<NewSeriesReply>().series.id;
        const { code } = (await yami.call('POST', `/api/series/${id}/invites`)).json<InviteCodeReply>();
        await kaiba.call('POST', '/api/invites/accept', { code });
        for (const userId of [await withDeck(yami, id), await withDeck(kaiba, id)]) {
            await packSessions(app.db).insertOne({ _id: new ObjectId(), seriesId: new ObjectId(id), userId, setIndex: 0, setName: TIMELINE[0]!, source: 'set', packs: [], flipped: [], stage: 'saved', active: true, createdAt: new Date() } as never);
        }
        const first = (await yami.call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'rival' })).json<DuelReply>().duel.id;
        await kaiba.call('POST', `/api/duels/${first}/accept`, { deckId: 'main' });
        await ready(first, [{ cookie: yami.cookie }, { cookie: kaiba.cookie }]);

        // Being played: not for either player.
        for (const p of [yami, kaiba]) {
            const res = await p.call('GET', `/api/duels/${first}/record`);
            expect(res.statusCode).toBe(409);
            expect(res.body).not.toContain('seed');
        }
        // Game 1 is over but the match isn't (game 2 is to come, with the same decks): still not.
        await yami.call('POST', `/api/duels/${first}/concede`);
        const second = (await lookAt(first, { cookie: yami.cookie })).duel.next as string;
        expect(second).toBeTruthy();
        expect((await kaiba.call('GET', `/api/duels/${first}/record`)).statusCode).toBe(409);
        // The match given up (before game 2 began): now the game that was played can be had, by its players only.
        await yami.call('POST', `/api/duels/${second}/concede`);
        await app.settleBackground();
        for (const p of [yami, kaiba]) {
            const res = await p.call('GET', `/api/duels/${first}/record`);
            expect(res.statusCode).toBe(200);
            expect(res.json<DuelRecordReply>()).toMatchObject({ setup: { seed: expect.any(Array) as unknown[] }, answers: expect.any(Array) as unknown[] });
        }
        expect((await (await player('Joey')).call('GET', `/api/duels/${first}/record`)).statusCode).toBe(404);
    });

    it('refuses a guest deck that is too small, has unknown cards, or is at a set that does not exist', async () => {
        const post = (payload: object) => app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'bot', ...payload } });
        expect((await post({ deck: { main: DECK.slice(0, 30), extra: [] } })).statusCode).toBe(400);
        expect((await post({ deck: { main: [...DECK.slice(1), 12345678], extra: [] } })).statusCode).toBe(409);
        expect((await post({ deck: { main: [...DECK.slice(4), 46986414, 46986414, 46986414, 46986414], extra: [] } })).statusCode).toBe(409);
        expect((await post({ setName: 'Nope' })).statusCode).toBe(404);
        expect((await post({})).statusCode).toBe(201);
    });

    it('practices against a duelist from the anime: their name, their level and their deck of that era', async () => {
        const post = (payload: object) => app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'bot', ...payload } });
        // Only one of the roster, an era of theirs, and only against the bot.
        expect((await post({ duelist: { id: 'jaden' } })).statusCode).toBe(400);
        expect((await post({ duelist: { id: 'joey', era: 'gx' } })).statusCode).toBe(400);
        // (a competitive build only where the era has one)
        expect((await post({ duelist: { id: 'ishizu', era: 'bc+' } })).statusCode).toBe(400);
        expect((await post({ against: 'solo', duelist: { id: 'joey' } })).statusCode).toBe(400);

        const started = await post({ duelist: { id: 'joey', era: 'bc' } });
        expect(started.statusCode).toBe(201);
        const { duel, token } = started.json<GuestDuelReply>();
        const stored = await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(duel.id) });
        const botSeat = stored!.players.findIndex((p) => p.bot);
        expect(stored!.players[botSeat]).toMatchObject({ name: 'Joey Wheeler', bot: true, level: 'normal', duelist: 'joey', era: 'bc' });
        const joey = duelistDeck(duelistById('joey')!, 'bc').deck;
        // With his list's side deck, to side with between games.
        expect(joey.side).toHaveLength(7);
        expect(stored!.match!.registered[botSeat]).toEqual({ main: joey.main, extra: joey.extra, side: joey.side });
        expect(stored!.match!.registered[1 - botSeat]).toMatchObject({ main: DECK });

        // The game is dealt with Joey's deck on his side, and the board names him.
        await ready(duel.id, [{ 'x-duel-token': token }]);
        const device = (await app.inject({ method: 'GET', url: `/api/duels/${duel.id}`, headers: { 'x-duel-token': token } })).json<DuelLookReply>().device!;
        const setup = device.setup as DuelSetup;
        const his = 1 - device.team;
        expect(setup.names[his]).toBe('Joey Wheeler');
        expect(setup.decks[his]!.main.length).toBe(joey.main.length);
        expect(setup.decks[his]!.extra.length).toBe(joey.extra.length);
        expect(setup.botLevel).toBe('normal');
        // Its summary says who the bot is.
        expect(started.json<GuestDuelReply>().duel.players).toContainEqual({ name: 'Joey Wheeler', bot: true, duelist: 'joey', era: 'bc' });
    });

    it("practices against a duelist's competitive build of an era", async () => {
        const started = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'bot', duelist: { id: 'kaiba', era: 'bc+' } } });
        expect(started.statusCode).toBe(201);
        const stored = await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(started.json<GuestDuelReply>().duel.id) });
        const botSeat = stored!.players.findIndex((p) => p.bot);
        expect(stored!.players[botSeat]).toMatchObject({ name: 'Seto Kaiba', level: 'hard', duelist: 'kaiba', era: 'bc+' });
        const built = duelistDeck(duelistById('kaiba')!, 'bc+');
        expect(built.competitive).toBe(true);
        expect(built.deck).not.toEqual(duelistDeck(duelistById('kaiba')!, 'bc').deck);
        // (This list has no side deck.)
        expect(stored!.match!.registered[botSeat]).toEqual({ main: built.deck.main, extra: built.deck.extra, side: [] });
    });

    it('lets the rival accept a challenge, plays it out, and records the result on the series', async () => {
        const yami = await player('Yami');
        const kaiba = await player('Kaiba');
        const id = (await yami.call('POST', '/api/series', { name: 'Battle City', mode: 'duo', startSetIndex: 0, packsPerSet: 12 })).json<NewSeriesReply>().series.id;
        const { code } = (await yami.call('POST', `/api/series/${id}/invites`)).json<InviteCodeReply>();
        await kaiba.call('POST', '/api/invites/accept', { code });
        const ids = [await withDeck(yami, id), await withDeck(kaiba, id)];
        for (const userId of ids) {
            await packSessions(app.db).insertOne({ _id: new ObjectId(), seriesId: new ObjectId(id), userId, setIndex: 0, setName: TIMELINE[0]!, source: 'set', packs: [], flipped: [], stage: 'saved', active: true, createdAt: new Date() } as never);
        }

        const challenge = (await yami.call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'rival' })).json<DuelReply>().duel;
        expect(challenge).toMatchObject({ kind: 'rival', status: 'waiting', challenger: 'Yami' });
        await app.settleBackground();
        const note = (await kaiba.call('GET', '/api/notifications')).json<NotificationsReply>().notifications[0];
        expect(note).toMatchObject({ type: 'duel-challenge', payload: { from: 'Yami', duelId: challenge.id } });
        expect((await kaiba.call('GET', `/api/series/${id}/duels/open`)).json<OpenDuelsReply>().duels).toHaveLength(1);
        // The list says which deck each asker brought: the challenger's own, and none yet for the rival.
        expect((await yami.call('GET', `/api/series/${id}/duels/open`)).json<OpenDuelsReply>().duels[0]!.deckId).toBe('main');
        expect((await kaiba.call('GET', `/api/series/${id}/duels/open`)).json<OpenDuelsReply>().duels[0]!.deckId).toBeNull();
        // The challenger can't accept their own challenge.
        expect((await yami.call('POST', `/api/duels/${challenge.id}/accept`, { deckId: 'main' })).statusCode).toBe(409);

        expect((await kaiba.call('POST', `/api/duels/${challenge.id}/accept`, { deckId: 'main' })).json<DuelReply>().duel.status).toBe('pregame');
        // Nothing is booked until the match is decided.
        const { ends: [a, b], games } = await playMatch([yami, kaiba], challenge.id);
        expect(a!.result!.winner === 'me').toBe(b!.result!.winner === 'opp');
        expect(a!.match!.over).toBe(true);
        expect(a!.match!.score).toEqual([b!.match!.score[1], b!.match!.score[0]]);
        expect(Math.max(...a!.match!.score)).toBe(2);
        expect(games.length).toBe(a!.match!.score[0] + a!.match!.score[1]);

        await app.settleBackground();
        const series = await seriesCollection(app.db).findOne({ _id: new ObjectId(id) });
        expect(series!.matchHistory).toHaveLength(1);
        expect(series!.currentSetName).toBe(TIMELINE[1]);
        // Both played it to the end: neither is told the result, they saw it.
        for (const p of [yami, kaiba]) expect((await p.call('GET', '/api/notifications')).json<NotificationsReply>().notifications.map((n: { type: string }) => n.type)).not.toContain('duel-result');
    });

    it("tells a player who isn't looking that it's their move, once, and the result only if they weren't there", async () => {
        const yami = await player('Yami');
        const kaiba = await player('Kaiba');
        const id = (await yami.call('POST', '/api/series', { name: 'Battle City', mode: 'duo', startSetIndex: 0, packsPerSet: 12 })).json<NewSeriesReply>().series.id;
        const { code } = (await yami.call('POST', `/api/series/${id}/invites`)).json<InviteCodeReply>();
        await kaiba.call('POST', '/api/invites/accept', { code });
        for (const userId of [await withDeck(yami, id), await withDeck(kaiba, id)]) {
            await packSessions(app.db).insertOne({ _id: new ObjectId(), seriesId: new ObjectId(id), userId, setIndex: 0, setName: TIMELINE[0]!, source: 'set', packs: [], flipped: [], stage: 'saved', active: true, createdAt: new Date() } as never);
        }
        for (const [p, endpoint] of [[yami, 'https://fcm.googleapis.com/fcm/send/yami'], [kaiba, 'https://fcm.googleapis.com/fcm/send/kaiba']] as const) {
            await p.call('POST', '/api/push/subscriptions', { endpoint, keys: { p256dh: 'BPk3', auth: 'a1' } });
        }
        const duelId = (await yami.call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'rival' })).json<DuelReply>().duel.id;
        await kaiba.call('POST', `/api/duels/${duelId}/accept`, { deckId: 'main' });
        await ready(duelId, [{ cookie: yami.cookie }, { cookie: kaiba.cookie }]);
        await app.settleBackground();
        await app.db.collection('notifications').deleteMany({});
        pushed = [];

        /** Opens the duel and answers what's asked until it waits on the other player. Returns how many answers. */
        const playUntilStuck = async (p: Player) => {
            const socket = await app.injectWS(`/api/duels/${duelId}/live`, { headers: { cookie: p.cookie }, socket: { remoteAddress: '127.0.0.1' } } as never);
            let answered = 0;
            await new Promise<void>((resolve) => {
                let quiet = setTimeout(resolve, 1500);
                socket.on('message', (raw: Buffer) => {
                    clearTimeout(quiet);
                    quiet = setTimeout(resolve, 1500);
                    const { state } = JSON.parse(raw.toString()) as DuelServerMessage;
                    if (state.prompt) {
                        answered++;
                        socket.send(JSON.stringify({ type: 'answer', seq: state.seq, answer: humanAnswer(state.prompt) }));
                    }
                });
            });
            socket.terminate();
            await new Promise((r) => setTimeout(r, 50));
            return answered;
        };
        // Whoever the duel waits on moves first; the other isn't looking.
        let [mover, away] = [kaiba, yami];
        if ((await playUntilStuck(kaiba)) === 0) {
            [mover, away] = [yami, kaiba];
            // At least one move. It is exactly one when the opening hand has nothing to Normal Summon
            // (about 1 hand in 15 with this deck): all there is to do on turn 1 is end it.
            expect(await playUntilStuck(yami)).toBeGreaterThan(0);
        }
        await app.settleBackground();
        const told = (await away.call('GET', '/api/notifications')).json<NotificationsReply>().notifications;
        expect(told).toHaveLength(1);
        expect(told[0]).toMatchObject({ type: 'duel-turn', read: false, payload: { from: mover.name, duelId } });
        expect((await mover.call('GET', '/api/notifications')).json<NotificationsReply>().notifications).toEqual([]);
        expect(pushed).toEqual([{ endpoint: `https://fcm.googleapis.com/fcm/send/${away.name.toLowerCase()}`, message: expect.objectContaining({ title: 'Your move', tag: `duel:${duelId}` }) as unknown }]);

        // Opening the duel is reading it.
        await playUntilStuck(away);
        await app.settleBackground();
        expect((await away.call('GET', '/api/notifications')).json<NotificationsReply>().notifications.filter((n: { type: string; read: boolean }) => n.type === 'duel-turn' && !n.read)).toEqual([]);

        // The mover gives the match up while the other is away: only the one who wasn't there hears how it ended.
        await app.db.collection('notifications').deleteMany({});
        pushed = [];
        expect((await mover.call('POST', `/api/duels/${duelId}/concede?match=1`)).statusCode).toBe(204);
        await app.settleBackground();
        expect((await away.call('GET', '/api/notifications')).json<NotificationsReply>().notifications).toMatchObject([{ type: 'duel-result', payload: { youWon: true, from: mover.name } }]);
        expect((await mover.call('GET', '/api/notifications')).json<NotificationsReply>().notifications).toEqual([]);
        expect(pushed.map((p) => p.endpoint)).toEqual([`https://fcm.googleapis.com/fcm/send/${away.name.toLowerCase()}`]);
    });

    it('writes nothing more of a duel once a player deletes their account, and tells the rival at the board', async () => {
        const yami = await player('Yugi');
        const kaiba = await player('Kaiba');
        const id = (await yami.call('POST', '/api/series', { name: 'Battle City', mode: 'duo', startSetIndex: 0, packsPerSet: 12 })).json<NewSeriesReply>().series.id;
        const { code } = (await yami.call('POST', `/api/series/${id}/invites`)).json<InviteCodeReply>();
        await kaiba.call('POST', '/api/invites/accept', { code });
        for (const userId of [await withDeck(yami, id), await withDeck(kaiba, id)]) {
            await packSessions(app.db).insertOne({ _id: new ObjectId(), seriesId: new ObjectId(id), userId, setIndex: 0, setName: TIMELINE[0]!, source: 'set', packs: [], flipped: [], stage: 'saved', active: true, createdAt: new Date(), updatedAt: new Date() } as never);
        }
        const duel = (await yami.call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'rival' })).json<DuelReply>().duel;
        await kaiba.call('POST', `/api/duels/${duel.id}/accept`, { deckId: 'main' });
        await ready(duel.id, [{ cookie: yami.cookie }, { cookie: kaiba.cookie }]);
        const open = async (p: Player) => {
            const socket = await app.injectWS(`/api/duels/${duel.id}/live`, { headers: { cookie: p.cookie }, socket: { remoteAddress: '127.0.0.1' } } as never);
            const seen: DuelState[] = [];
            socket.on('message', (raw: Buffer) => seen.push((JSON.parse(raw.toString()) as DuelServerMessage).state));
            return { socket, seen, closed: new Promise<number>((done) => socket.on('close', (c: number) => done(c))) };
        };
        const [y, k] = [await open(yami), await open(kaiba)];
        await expect.poll(() => Math.min(y.seen.length, k.seen.length)).toBeGreaterThan(0);

        // Gone from storage first, as the deletion does it, with a move still on its way: it isn't written.
        const stored = () => app.db.collection('duels').find<DuelDoc>({}).toArray();
        await app.db.collection('duels').updateOne({ _id: new ObjectId(duel.id) }, { $set: { status: 'cancelled' } });
        y.socket.send(JSON.stringify({ type: 'concede' }));
        await new Promise((r) => setTimeout(r, 300));
        expect(await stored()).toMatchObject([{ status: 'cancelled', reason: null, winner: null }]);
        await app.db.collection('duels').updateOne({ _id: new ObjectId(duel.id) }, { $set: { status: 'active' } });

        expect((await yami.call('POST', '/api/account/delete', { password: 'heart of the cards' })).statusCode).toBe(204);
        expect(await k.closed).toBe(4404);
        expect(k.seen.at(-1)!.result).toMatchObject({ winner: null, reason: 'The other duelist deleted their account', calledOff: true });
        await app.settleBackground();
        const left = await stored();
        expect(left).toHaveLength(1);
        expect(left[0]!.status).toBe('cancelled');
        expect(JSON.stringify(left)).not.toContain('Yugi');
    });

    it("keeps a player's practice within bounds: so many games started in a day, and none too big to have been played", async () => {
        const yami = await player('Yami');
        const id = (await yami.call('POST', '/api/series', { name: 'Alone', mode: 'solo', startSetIndex: 0, packsPerSet: 12 })).json<NewSeriesReply>().series.id;
        await withDeck(yami, id);
        const start = () => yami.call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'solo' });
        const duels = app.db.collection<DuelDoc>('duels');
        const end = async (answers: string[]) => {
            const _id = new ObjectId((await start()).json<DuelReply>().duel.id);
            await duels.updateOne({ _id }, { $set: { answers } });
            expect((await yami.call('POST', `/api/duels/${_id.toHexString()}/concede`)).statusCode).toBeLessThan(300);
            return (await duels.findOne({ _id }))!;
        };
        expect((await end(['{}'])).expiresAt).toBeUndefined();
        const big = await end(['x'.repeat(GUEST_KEPT_BYTES)]);
        expect(big.status).toBe('finished');
        expect(big.expiresAt!.getTime()).toBeGreaterThan(Date.now());

        await duels.insertMany(Array.from({ length: USER_DAILY_PRACTICE }, () => ({ ...big, _id: new ObjectId(), answers: [] })));
        const refused = await start();
        expect(refused.statusCode).toBe(409);
        expect(refused.json<ErrorReply>().error).toMatch(/Too many/);
        // A day later there's room again.
        await duels.updateMany({}, { $set: { createdAt: new Date(Date.now() - 25 * 60 * 60_000) } });
        expect((await start()).statusCode).toBeLessThan(300);
    });

    it('calls a rival duel off only when both players agree: nothing is recorded, and a new challenge can be sent', async () => {
        const yami = await player('Yami');
        const kaiba = await player('Kaiba');
        const id = (await yami.call('POST', '/api/series', { name: 'Battle City', mode: 'duo', startSetIndex: 0, packsPerSet: 12 })).json<NewSeriesReply>().series.id;
        const { code } = (await yami.call('POST', `/api/series/${id}/invites`)).json<InviteCodeReply>();
        await kaiba.call('POST', '/api/invites/accept', { code });
        for (const userId of [await withDeck(yami, id), await withDeck(kaiba, id)]) {
            await packSessions(app.db).insertOne({ _id: new ObjectId(), seriesId: new ObjectId(id), userId, setIndex: 0, setName: TIMELINE[0]!, source: 'set', packs: [], flipped: [], stage: 'saved', active: true, createdAt: new Date(), updatedAt: new Date() } as never);
        }
        const duel = (await yami.call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'rival' })).json<DuelReply>().duel;
        await kaiba.call('POST', `/api/duels/${duel.id}/accept`, { deckId: 'main' });
        await ready(duel.id, [{ cookie: yami.cookie }, { cookie: kaiba.cookie }]);

        // Each player's socket, and the next state it's sent that fits.
        const open = async (p: Player, which = duel.id) => {
            const socket = await app.injectWS(`/api/duels/${which}/live`, { headers: { cookie: p.cookie }, socket: { remoteAddress: '127.0.0.1' } } as never);
            const seen: DuelServerMessage['state'][] = [];
            const waiting: { fits: (s: DuelServerMessage['state']) => boolean; done: (s: DuelServerMessage['state']) => void }[] = [];
            socket.on('message', (raw: Buffer) => {
                const { state } = JSON.parse(raw.toString()) as DuelServerMessage;
                seen.push(state);
                for (const w of [...waiting]) if (w.fits(state)) { waiting.splice(waiting.indexOf(w), 1); w.done(state); }
            });
            const next = (fits: (s: DuelServerMessage['state']) => boolean) => new Promise<DuelServerMessage['state']>((done, fail) => {
                const hit = seen.find(fits);
                if (hit) return done(hit);
                waiting.push({ fits, done });
                setTimeout(() => fail(new Error(`${p.name}: no such state`)), 10_000);
            });
            return { socket, next, forget: () => seen.splice(0) };
        };
        const [y, k] = [await open(yami), await open(kaiba)];
        await Promise.all([y.next(() => true), k.next(() => true)]);

        // Yami asks: Kaiba is asked, and told in the bell. Kaiba refuses: the duel goes on.
        y.socket.send(JSON.stringify({ type: 'call-off', agree: true }));
        expect((await k.next((s) => s.callOff === 'asking')).result).toBeNull();
        await y.next((s) => s.callOff === 'asked');
        await app.settleBackground();
        expect((await kaiba.call('GET', '/api/notifications')).json<NotificationsReply>().notifications[0]).toMatchObject({ type: 'duel-call-off', payload: { from: 'Yami', duelId: duel.id, done: false } });
        // It's kept with the duel, for a page that looks later.
        expect((await kaiba.call('GET', `/api/duels/${duel.id}`)).json<DuelLookReply>().state!.callOff).toBe('asking');
        y.forget(); k.forget();
        k.socket.send(JSON.stringify({ type: 'call-off', agree: false }));
        expect((await y.next((s) => s.callOff === undefined)).result).toBeNull();
        expect((await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(duel.id) }))!.status).toBe('active');

        // Asked again and taken back, over and over: one notice, not one for each.
        const asks = async () => { await app.settleBackground(); return (await kaiba.call('GET', '/api/notifications')).json<NotificationsReply>().notifications.filter((n) => n.type === 'duel-call-off').length; };
        expect(await asks()).toBe(1);
        // Asked again and agreed to: over, with no winner.
        y.forget(); k.forget();
        y.socket.send(JSON.stringify({ type: 'call-off', agree: true }));
        await k.next((s) => s.callOff === 'asking');
        k.socket.send(JSON.stringify({ type: 'call-off', agree: true }));
        const [endY, endK] = await Promise.all([y.next((s) => !!s.result), k.next((s) => !!s.result)]);
        expect(endY.result).toMatchObject({ winner: null, calledOff: true });
        expect(endK.result).toMatchObject({ winner: null, calledOff: true });
        y.socket.terminate(); k.socket.terminate();

        await app.settleBackground();
        const stored = await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(duel.id) });
        expect(stored).toMatchObject({ status: 'cancelled', winner: null });
        expect(stored!.openKey).toBeUndefined();
        const series = await seriesCollection(app.db).findOne({ _id: new ObjectId(id) });
        expect(series!.matchHistory).toEqual([]);
        expect(series!.currentSetName).toBe(TIMELINE[0]);
        // They can duel again.
        const again = (await kaiba.call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'rival' })).json<DuelReply>().duel.id;
        await yami.call('POST', `/api/duels/${again}/accept`, { deckId: 'main' });
        await ready(again, [{ cookie: kaiba.cookie }, { cookie: yami.cookie }]);

        // This time the one whose move it is never comes back. The other asks, and after a day without an answer ends it alone.
        const [y2, k2] = [await open(yami, again), await open(kaiba, again)];
        const mine = (await y2.next(() => true)).prompt !== null;
        await k2.next(() => true);
        const [away, stays] = mine ? [y2, k2] : [k2, y2];
        // (The one whose move it is can't do that: they'd be holding it up themselves.)
        away.socket.send(JSON.stringify({ type: 'call-off', agree: true }));
        expect((await away.next((s) => s.callOff === 'asked')).callOffAlone).toBeUndefined();
        away.socket.send(JSON.stringify({ type: 'call-off', agree: false }));
        await stays.next((s) => s.callOff === 'asking');
        stays.forget();
        await new Promise((r) => setTimeout(r, 100));
        stays.socket.send(JSON.stringify({ type: 'call-off', agree: true }));
        expect((await stays.next((s) => s.callOff === 'asked')).callOffAlone).toMatchObject({ now: false });
        away.socket.terminate();
        vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 25 * 3_600_000 });
        try {
            stays.socket.send(JSON.stringify({ type: 'call-off', agree: true }));
            expect((await stays.next((s) => !!s.result)).result).toMatchObject({ winner: null, calledOff: true, reason: `${mine ? 'Yami' : 'Kaiba'} was away too long` });
        } finally {
            vi.useRealTimers();
        }
        stays.socket.terminate();
        await app.settleBackground();
        expect((await seriesCollection(app.db).findOne({ _id: new ObjectId(id) }))!.matchHistory).toEqual([]);
    });

    it('calls a rival match off before a game starts, when the rival never throws a hand: only when both agree', async () => {
        const yami = await player('Yami');
        const kaiba = await player('Kaiba');
        const id = (await yami.call('POST', '/api/series', { name: 'Battle City', mode: 'duo', startSetIndex: 0, packsPerSet: 12 })).json<NewSeriesReply>().series.id;
        const { code } = (await yami.call('POST', `/api/series/${id}/invites`)).json<InviteCodeReply>();
        await kaiba.call('POST', '/api/invites/accept', { code });
        for (const userId of [await withDeck(yami, id), await withDeck(kaiba, id)]) {
            await packSessions(app.db).insertOne({ _id: new ObjectId(), seriesId: new ObjectId(id), userId, setIndex: 0, setName: TIMELINE[0]!, source: 'set', packs: [], flipped: [], stage: 'saved', active: true, createdAt: new Date(), updatedAt: new Date() } as never);
        }
        const duel = (await yami.call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'rival' })).json<DuelReply>().duel;
        await kaiba.call('POST', `/api/duels/${duel.id}/accept`, { deckId: 'main' });
        const y = { cookie: yami.cookie }, k = { cookie: kaiba.cookie };
        // Yami throws; Kaiba never does. Taking back a request nobody made does nothing.
        await pregame(duel.id, y, { rps: 'rock' });
        expect((await pregame(duel.id, y, { callOff: false })).statusCode).toBe(409);

        // Yami asks: Kaiba is asked, on the screen and in the bell. Asking twice does nothing.
        expect((await pregame(duel.id, y, { callOff: true })).json<PregameReply>().pregame!.callOff).toBe('asked');
        expect((await pregame(duel.id, y, { callOff: true })).statusCode).toBe(409);
        expect((await lookAt(duel.id, k)).pregame!.callOff).toBe('asking');
        await app.settleBackground();
        expect((await kaiba.call('GET', '/api/notifications')).json<NotificationsReply>().notifications[0]).toMatchObject({ type: 'duel-call-off', payload: { from: 'Yami', duelId: duel.id, done: false } });

        // Kaiba refuses: the match goes on, and nobody is asked any more.
        expect((await pregame(duel.id, k, { callOff: false })).json<PregameReply>().duel.status).toBe('pregame');
        expect((await lookAt(duel.id, y)).pregame!.callOff).toBeUndefined();

        // Asked again, Yami takes it back; asked once more, Kaiba agrees: off, with no winner.
        await pregame(duel.id, y, { callOff: true });
        await pregame(duel.id, y, { callOff: false });
        expect((await lookAt(duel.id, k)).pregame!.callOff).toBeUndefined();
        await pregame(duel.id, y, { callOff: true });
        expect((await lookAt(duel.id, y)).pregame!.callOffAlone).toMatchObject({ now: false });
        expect((await pregame(duel.id, k, { callOff: true })).json<PregameReply>().duel.status).toBe('cancelled');
        await app.settleBackground();
        expect((await yami.call('GET', '/api/notifications')).json<NotificationsReply>().notifications[0]).toMatchObject({ type: 'duel-call-off', payload: { from: 'Kaiba', duelId: duel.id, done: true } });
        const stored = await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(duel.id) });
        expect(stored).toMatchObject({ status: 'cancelled', winner: null, match: { over: true, winner: null } });
        expect(stored!.pre!).toBeUndefined();
        expect(stored!.openKey).toBeUndefined();
        // Nothing booked, and a new challenge can be sent; a called-off match takes no more steps.
        const series = await seriesCollection(app.db).findOne({ _id: new ObjectId(id) });
        expect(series!.matchHistory).toEqual([]);
        expect((await pregame(duel.id, k, { rps: 'paper' })).statusCode).toBe(409);
        expect((await kaiba.call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'rival' })).statusCode).toBe(201);
    });

    it("lends a duelist's deck for practice: two from the start, the others once you've beaten them with it", async () => {
        const yugi = await player('Yugi');
        const id = (await yugi.call('POST', '/api/series', { name: 'Solo', mode: 'solo', startSetIndex: 0, packsPerSet: 12 })).json<NewSeriesReply>().series.id;
        const start = (payload: object) => yugi.call('POST', `/api/series/${id}/duels`, { against: 'bot', ...payload });
        // One deck, saved or borrowed; a deck on the roster; and never against the rival.
        expect((await start({})).statusCode).toBe(400);
        expect((await start({ deckId: 'main', borrow: 'kaiba:dk' })).statusCode).toBe(400);
        expect((await start({ borrow: 'jaden:gx' })).statusCode).toBe(400);
        expect((await start({ borrow: 'kaiba:dk', against: 'rival' })).statusCode).toBe(400);
        // Joey's isn't won yet.
        expect((await start({ borrow: 'joey:bc' })).statusCode).toBe(404);
        expect((await yugi.call('GET', '/api/duels/practice/record')).json<PracticeRecordReply>().beaten).toEqual([]);

        // Kaiba's Duelist Kingdom deck is there from the start, with no saved deck at all.
        const started = await start({ borrow: 'kaiba:dk' });
        expect(started.statusCode).toBe(201);
        const stored = await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(started.json<DuelReply>().duel.id) });
        const seat = stored!.players.findIndex((p) => !p.bot);
        const kaiba = duelistDeck(duelistById('kaiba')!, 'dk').deck;
        expect(stored!.players[seat]).toMatchObject({ deckId: 'borrowed:kaiba:dk' });
        expect(stored!.match!.registered[seat]).toEqual({ main: kaiba.main, extra: kaiba.extra, side: kaiba.side ?? [] });
        // (The practice bot plays a copy of it.)
        expect(stored!.match!.registered[1 - seat]).toMatchObject({ main: kaiba.main });
        expect((await yugi.call('POST', `/api/duels/${started.json<DuelReply>().duel.id}/concede?match=1`)).statusCode).toBe(204);
        // Giving up against the bot is no win: nothing is lent for it.
        expect((await yugi.call('GET', '/api/duels/practice/record')).json<PracticeRecordReply>().beaten).toEqual([]);

        // A practice match won against Joey in his Battle City deck lends that deck, and only that one.
        const me = stored!.challengerId;
        await app.db.collection('duels').insertOne({
            kind: 'practice', status: 'finished', challengerId: me, seriesId: stored!.seriesId, players: [{ userId: me, name: 'Yugi', deckId: 'main', bot: false }, { userId: null, name: 'Joey Wheeler', deckId: null, bot: true, duelist: 'joey', era: 'bc' }],
            match: { game: 2, games: 3, wins: [2, 0], over: true, winner: 0 }, answers: [], winner: 0, createdAt: new Date(), updatedAt: new Date(),
        });
        expect((await yugi.call('GET', '/api/duels/practice/record')).json<PracticeRecordReply>()).toMatchObject({ record: { joey: { won: 1, lost: 0, drawn: 0 } }, beaten: ['joey:bc'] });
        expect((await start({ borrow: 'joey:dk' })).statusCode).toBe(404);
        const second = await start({ borrow: 'joey:bc', duelist: { id: 'kaiba', era: 'dk' } });
        expect(second.statusCode).toBe(201);
        const joey = duelistDeck(duelistById('joey')!, 'bc').deck;
        const again = await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(second.json<DuelReply>().duel.id) });
        expect(again!.match!.registered[again!.players.findIndex((p) => !p.bot)]).toEqual({ main: joey.main, extra: joey.extra, side: joey.side });
    });

    it("can't call a match against the bot off: there's no one to ask (giving up ends practice)", async () => {
        const { duel, token } = (await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [] }, setName: TIMELINE[0], against: 'bot' } })).json<GuestDuelReply>();
        const mine = { 'x-duel-token': token };
        expect((await pregame(duel.id, mine, { callOff: true })).statusCode).toBe(409);
        expect((await lookAt(duel.id, mine)).pregame!.callOff).toBeUndefined();
    });

    it('says how rock-paper-scissors went when the bot wins it: the throw that loses starts the game at once', async () => {
        // The bot throws at random: new matches until it wins one (a tie is thrown again).
        for (let match = 0; match < 40; match++) {
            const { duel, token } = (await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [], side: [] }, setName: TIMELINE[0], against: 'bot' } })).json<GuestDuelReply>();
            const mine = { 'x-duel-token': token };
            let res = (await pregame(duel.id, mine, { rps: 'rock' })).json<PregameReply>();
            for (let i = 0; i < 30 && res.pregame?.rps; i++) res = (await pregame(duel.id, mine, { rps: 'rock' })).json<PregameReply>();
            if (res.pregame) {
                // You won: you choose, under the showdown; nothing has started.
                expect(res.started).toBeUndefined();
                await app.inject({ method: 'POST', url: `/api/duels/${duel.id}/concede`, headers: mine });
                continue;
            }
            // The bot won and chose to go first, in the same step: the reply says so, for the showdown
            // to play before the game is dealt.
            expect(res.duel.status).toBe('active');
            expect(res.started).toEqual({ rps: { mine: 'rock', theirs: 'paper', won: false }, first: false });
            return;
        }
        throw new Error('the bot never won rock-paper-scissors');
    });

    it('opens a match on rock-paper-scissors, and lets the loser of a game side deck and choose who goes first', async () => {
        const SANGAN = 26202165;
        const started = await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: { main: DECK, extra: [], side: [SANGAN, SANGAN] }, setName: TIMELINE[0], against: 'bot' } });
        const { duel, token } = started.json<GuestDuelReply>();
        const mine = { 'x-duel-token': token };
        // Game 1: a hand to throw; no side decking yet. A tie is thrown again.
        let view = (await lookAt(duel.id, mine)).pregame;
        expect(view).toMatchObject({ game: 1, score: [0, 0], rival: { name: 'Practice Bot', bot: true }, rps: { mine: null } });
        expect(view!.siding).toBeUndefined();
        expect((await pregame(duel.id, mine, { first: true })).statusCode).toBe(409);
        for (let i = 0; i < 30 && view?.rps; i++) view = (await pregame(duel.id, mine, { rps: 'paper' })).json<PregameReply>().pregame;
        // Decided: the winner chooses. The bot, winning, goes first and the game starts; winning yourself, you choose.
        if (view) {
            expect(view.chooser).toMatchObject({ side: 'me', why: 'rps', hands: { mine: 'paper', theirs: 'rock' }, chosen: false });
            expect((await pregame(duel.id, mine, { first: false })).json<PregameReply>().duel.status).toBe('active');
            const state = await deviceState(duel.id, mine);
            // The bot went first: it's on its turn 1, or has finished it and you're on turn 2.
            expect(state.view.turn === 1 ? state.view.turnPlayer : state.view.turn).toBe(state.view.turn === 1 ? 'opp' : 2);
        }
        expect((await lookAt(duel.id, mine)).duel.status).toBe('active');
        // Either way the board is told how it went, for its showdown: you threw paper.
        expect((await lookAt(duel.id, mine)).match!.rps).toEqual(view ? { mine: 'paper', theirs: 'rock', won: true } : { mine: 'paper', theirs: 'scissors', won: false });
        // Lose game 1 (a surrender): the loser side decks and chooses who goes first in game 2.
        await app.inject({ method: 'POST', url: `/api/duels/${duel.id}/concede`, headers: mine });
        const after = await lookAt(duel.id, mine);
        expect(after.duel).toMatchObject({ status: 'finished', match: { game: 1, over: false } });
        expect(after.match).toMatchObject({ game: 1, score: [0, 1], over: false, next: expect.any(String) as string });
        const next: string = after.match!.next!;
        view = (await lookAt(next, mine)).pregame;
        expect(view).toMatchObject({ game: 2, score: [0, 1], chooser: { side: 'me', why: 'lost', chosen: false }, siding: { done: false, rivalDone: true } });
        expect(view!.siding!.deck).toEqual({ main: DECK, extra: [], side: [SANGAN, SANGAN] });
        // Not the registered deck with cards swapped: a card from nowhere, or a main deck a card short.
        const swapped = { main: [SANGAN, ...DECK.slice(1)], extra: [], side: [DECK[0]!, SANGAN] };
        expect((await pregame(next, mine, { deck: { ...swapped, main: [46986414, ...DECK.slice(1)] } })).statusCode).toBe(409);
        expect((await pregame(next, mine, { deck: { main: DECK, extra: [], side: [SANGAN] } })).statusCode).toBe(409);
        view = (await pregame(next, mine, { deck: swapped })).json<PregameReply>().pregame;
        expect(view!.siding).toMatchObject({ done: true, deck: swapped });
        expect((await pregame(next, mine, { deck: swapped })).statusCode).toBe(409);
        expect((await pregame(next, mine, { first: true })).json<PregameReply>().duel.status).toBe('active');
        // Game 2 had no rock-paper-scissors.
        expect((await lookAt(next, mine)).match!.rps).toBeUndefined();
        const second = await deviceState(next, mine);
        expect([second.view.turn, second.view.turnPlayer]).toEqual([1, 'me']);
        expect(second.match).toMatchObject({ game: 2, score: [0, 1], over: false });
        // The side-decked deck is the one dealt: 40 cards between the hand and the Deck.
        expect(second.view.me.deck + second.view.me.hand.length).toBe(40);
        const stored = await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(next) });
        expect(stored!.match!.current.find((d) => d.side.includes(DECK[0]!))).toMatchObject(swapped);
        // Losing again loses the match, 0-2: no third game.
        await app.inject({ method: 'POST', url: `/api/duels/${next}/concede`, headers: mine });
        expect((await lookAt(next, mine)).match).toEqual({ game: 2, games: 3, score: [0, 2], over: true, winner: 'opp' });
    });

    it('lets the bot side deck between games, from the cards you showed it', async () => {
        const MST = 5318639, MIRROR_FORCE = 44095762, REINFORCEMENTS = 17814387, MYSTICAL_ELF = 15025844;
        // The bot plays a mirror of your deck, side deck and all.
        const registered = { main: DECK, extra: [], side: [MST, MST, MST] };
        const { duel, token } = (await app.inject({ method: 'POST', url: '/api/duels/practice', payload: { deck: registered, setName: TIMELINE[0], against: 'bot' } })).json<GuestDuelReply>();
        const mine = { 'x-duel-token': token };
        await ready(duel.id, [mine]);
        // In game 1 you show plenty of backrow (as if sprung over the game), then give the game up.
        const before = await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(duel.id) });
        // A started game keeps its players in turn order (by team); the match's decks and what was shown
        // are by seat. `seats` maps one to the other: who went first is down to rock-paper-scissors.
        const seat = before!.seats![before!.players.findIndex((p) => !p.bot)]!, botSeat = (1 - seat) as Seat;
        const shown: number[][] = [[], []];
        shown[seat] = [MIRROR_FORCE, REINFORCEMENTS, REINFORCEMENTS, 4206964];
        await app.db.collection('duels').updateOne({ _id: new ObjectId(duel.id) }, { $set: { 'match.shown': shown } });
        await app.inject({ method: 'POST', url: `/api/duels/${duel.id}/concede`, headers: mine });

        // Game 2: the bot has sided in its three Typhoons, for its three weakest cards (the Mystical Elves).
        const next: string = (await lookAt(duel.id, mine)).match!.next!;
        const stored = await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(next) });
        const sided = stored!.pre!.decks[botSeat];
        expect(sided!.main.filter((c: number) => c === MST)).toHaveLength(3);
        expect(sided!.main).not.toContain(MYSTICAL_ELF);
        expect(sided!.side.sort()).toEqual([MYSTICAL_ELF, MYSTICAL_ELF, MYSTICAL_ELF]);
        expect(sided!.main).toHaveLength(40);
        // What you showed is kept with the match; your own deck is yours to side, as it stands.
        expect(stored!.match!.shown![seat]).toEqual(expect.arrayContaining(shown[seat]!));
        expect((await lookAt(next, mine)).pregame!.siding).toMatchObject({ deck: registered, done: false, rivalDone: true });
        // It's the deck the bot is dealt.
        await ready(next, [mine]);
        const game2 = await app.db.collection('duels').findOne<DuelDoc>({ _id: new ObjectId(next) });
        const botTeam = game2!.seats!.indexOf(botSeat);
        expect(game2!.setup!.decks[botTeam]!.main.filter((c: number) => c === MST)).toHaveLength(3);
    });

    /** Two players in a duo series, each with a deck, and this set's packs saved by those in `saved`. */
    async function rivals(saved = [0, 1]) {
        const yami = await player('Yami'), kaiba = await player('Kaiba');
        const id = (await yami.call('POST', '/api/series', { name: 'Battle City', mode: 'duo', startSetIndex: 0, packsPerSet: 12 })).json<NewSeriesReply>().series.id;
        const { code } = (await yami.call('POST', `/api/series/${id}/invites`)).json<InviteCodeReply>();
        await kaiba.call('POST', '/api/invites/accept', { code });
        const ids = [await withDeck(yami, id), await withDeck(kaiba, id)];
        const save = (i: number) => packSessions(app.db).insertOne({ _id: new ObjectId(), seriesId: new ObjectId(id), userId: ids[i], setIndex: 0, setName: TIMELINE[0]!, source: 'set', packs: [], flipped: [], stage: 'saved', active: true, createdAt: new Date() } as never);
        for (const i of saved) await save(i);
        const challenge = () => yami.call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'rival' });
        const accept = (duelId: string) => kaiba.call('POST', `/api/duels/${duelId}/accept`, { deckId: 'main' });
        const series = async () => (await seriesCollection(app.db).findOne({ _id: new ObjectId(id) }))!;
        return { yami, kaiba, id, save, challenge, accept, series };
    }

    it("starts no rival duel that couldn't be recorded: both players' packs saved, and no result waiting", async () => {
        const { yami, kaiba, id, save, challenge, accept, series } = await rivals([]);
        expect((await challenge()).json<ErrorReply>().error).toMatch(/Save this set's packs/);
        await save(0);
        expect((await challenge()).json<ErrorReply>().error).toMatch(/rival hasn't saved/);
        await save(1);
        const duelId = (await challenge()).json<DuelReply>().duel.id;
        // A result typed in while the challenge waits: it's answered before the duel can start.
        const { report } = (await kaiba.call('POST', `/api/series/${id}/matches`, { result: 'loss' })).json<ReportReply>();
        expect((await accept(duelId)).json<ErrorReply>().error).toMatch(/waiting for confirmation/);
        await yami.call('POST', `/api/series/${id}/matches/${report.id}/reject`);
        expect((await accept(duelId)).statusCode).toBe(200);
        // And none can be typed in during the match.
        expect((await kaiba.call('POST', `/api/series/${id}/matches`, { result: 'loss' })).json<ErrorReply>().error).toMatch(/still on/);
        await yami.call('POST', `/api/duels/${duelId}/concede?match=1`);
        await app.settleBackground();
        expect((await series()).matchHistory).toHaveLength(1);
    });

    it('records a played match over a typed-in result still waiting (one from before they were kept apart)', async () => {
        const { yami, kaiba, id, challenge, accept, series } = await rivals();
        const duelId = (await challenge()).json<DuelReply>().duel.id;
        await accept(duelId);
        const [y, k] = (await series()).memberIds;
        await app.db.collection('matchReports').insertOne({ seriesId: new ObjectId(id), setIndex: 0, setName: TIMELINE[0], reporterId: y, winnerId: y, loserId: k, status: 'pending', createdAt: new Date() });
        await yami.call('POST', `/api/duels/${duelId}/concede?match=1`);
        await app.settleBackground();
        const after = await series();
        expect(after.currentSetName).toBe(TIMELINE[1]);
        // Kaiba won what was played, whatever was typed.
        expect(after.matchHistory).toHaveLength(1);
        expect(after.matchHistory[0]!.winnerId!.equals(k!)).toBe(true);
        expect((await kaiba.call('GET', `/api/series/${id}`)).json<SeriesReply>().series.pendingReport ?? null).toBeNull();
    });

    it('takes a challenge away once the series has moved past its set', async () => {
        const { yami, kaiba, id, challenge, accept } = await rivals();
        const old = (await challenge()).json<DuelReply>().duel.id;
        const { report } = (await yami.call('POST', `/api/series/${id}/matches`, { result: 'win' })).json<ReportReply>();
        await kaiba.call('POST', `/api/series/${id}/matches/${report.id}/confirm`);
        expect((await accept(old)).statusCode).toBe(409);
        expect((await kaiba.call('GET', `/api/series/${id}/duels/open`)).json<OpenDuelsReply>().duels).toEqual([]);
        expect((await lookAt(old, { cookie: yami.cookie })).duel.status).toBe('cancelled');
        // It's out of a new challenge's way (which only waits for the new set's packs).
        expect((await challenge()).json<ErrorReply>().error).toMatch(/Save this set's packs/);
    });

    it('keeps a request to call the duel off when a move is taken back', async () => {
        const { yami, kaiba, challenge, accept } = await rivals();
        const duelId = (await challenge()).json<DuelReply>().duel.id;
        await accept(duelId);
        await ready(duelId, [{ cookie: yami.cookie }, { cookie: kaiba.cookie }]);
        const socks: { send(m: string): void; terminate(): void }[] = [];
        const done = await new Promise<{ seen: string | undefined; after: string | undefined }>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('the move was never taken back')), 20_000);
            const queue: [number, DuelState][] = [];
            let asked = false, backBy = -1;
            const handle = (who: number, state: DuelState) => {
                const p = state.prompt, rival = 1 - who;
                if (backBy >= 0) {
                    if (who !== backBy) return;
                    clearTimeout(timer);
                    return resolve({ seen: 'asking', after: state.callOff });
                }
                if (!p) return;
                if (p.kind === 'place' && p.back) {
                    if (!asked) {
                        asked = true;
                        socks[rival]!.send(JSON.stringify({ type: 'call-off', agree: true }));
                    } else if (state.callOff === 'asking') {
                        backBy = who;
                        socks[who]!.send(JSON.stringify({ type: 'back', seq: state.seq }));
                    }
                    return;
                }
                if (!asked) socks[who]!.send(JSON.stringify({ type: 'answer', seq: state.seq, answer: humanAnswer(p) }));
            };
            void (async () => {
                for (const [who, p] of [yami, kaiba].entries()) {
                    const sock = await app.injectWS(`/api/duels/${duelId}/live`, { headers: { cookie: p.cookie }, socket: { remoteAddress: '127.0.0.1' } } as never);
                    socks[who] = sock as never;
                    sock.on('message', (raw: Buffer) => {
                        const { state } = JSON.parse(raw.toString()) as DuelServerMessage;
                        if (socks.length < 2) queue.push([who, state]);
                        else handle(who, state);
                    });
                }
                for (const [who, state] of queue.splice(0)) handle(who, state);
            })().catch(reject);
        });
        for (const s of socks) s.terminate();
        expect(done).toEqual({ seen: 'asking', after: 'asking' });
    });

    it("ends a deleted run's open duels, and makes room for new practice when runs deleted before left some", async () => {
        const yami = await player('Yami');
        const run = async () => {
            const id = (await yami.call('POST', '/api/series', { name: 'Run', mode: 'solo', startSetIndex: 0, packsPerSet: 12 })).json<NewSeriesReply>().series.id;
            await withDeck(yami, id);
            return id;
        };
        const practice = (id: string) => yami.call('POST', `/api/series/${id}/duels`, { deckId: 'main', against: 'bot' });
        const first = await run();
        const duelId = new ObjectId((await practice(first)).json<DuelReply>().duel.id);
        await yami.call('POST', `/api/duels/${duelId.toHexString()}/concede?match=1`);
        const open = new ObjectId((await practice(first)).json<DuelReply>().duel.id);
        expect((await app.inject({ method: 'DELETE', url: `/api/series/${first}`, headers: { cookie: yami.cookie } })).statusCode).toBeLessThan(300);
        const duels = app.db.collection('duels');
        expect((await duels.findOne({ _id: open }))!.status).toBe('cancelled');
        // The finished one is still on the record.
        expect((await duels.findOne({ _id: duelId }))!.status).toBe('finished');

        // Ten left open by runs deleted before this.
        const { _id, ...left } = (await duels.findOne({ _id: open }))!;
        await duels.insertMany(Array.from({ length: 10 }, () => ({ ...left, seriesId: new ObjectId(), status: 'pregame' })));
        const second = await run();
        expect((await practice(second)).statusCode).toBe(201);
        expect(await duels.countDocuments({ status: 'pregame' })).toBe(1);
    });
});
