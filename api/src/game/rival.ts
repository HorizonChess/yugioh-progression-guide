import type { FastifyInstance } from 'fastify';
import { ObjectId } from 'mongodb';
import { WEIGHTS } from '@ygo/duel/deck/weights';
import { chooseDeck, disappointing, learnFrom, newMind, pickBan, pickCard, pickUnban, rethink, type Mind, type MindDeck, type Thinking } from '@ygo/duel/deck/mind';
import { banlistAt, duelistById, existedByCutoff, ownedCountsById, parseCollectionKey, resolvePrizeKind, resolveSetIndex, starlightGrant, wildcardGrant, SPIN_PRIZE, type RewardEntry } from '@ygo/shared';
import { whenOf } from '@ygo/duel/deck/builder';
import { loadEngine } from '../duel/engine';
import { dateOf } from './banlist';
import { ClaimError, claimReward } from './claims';
import { spinReward } from './matches';
import { packSessions, rerollSession, rollPacks, saveSession, type PackSessionDoc } from './packs';
import { cryptoRng } from './rng';
import { findPlayer, findSeries, seriesPlayersCollection, type SeriesDoc, type SeriesPlayerDoc } from './series';

/*
 * The bot rival of a solo run, off the board: it opens the same number of packs a set as the player, by the
 * same rules, spins and claims its prizes, and builds its decks (@ygo/duel/deck/mind.ts says how it thinks).
 *
 * It has a player record of its own in the run, under the series' `rival.id`: its cards, its rewards and its
 * mind. The player never sees them, but for what a duo rival would show (its claimed rewards, and its binder
 * to someone holding a Snatch Steal).
 *
 * Everything here can be stopped anywhere and started again: each step looks at what's already done.
 */

/** Changed when the builder gets better: every rival then thinks again. */
const BUILDER = 5;
/** What its mind was made up from: when this changes, it thinks again. */
const basis = (series: SeriesDoc, player: SeriesPlayerDoc, date: string | undefined) => [Object.values(player.collection).reduce((a, b) => a + b, 0), [...series.bannedCardIds].sort((a, b) => a - b).join(), BUILDER, banlistAt(date), date?.slice(0, 4)].join('|');

/** Lets the server answer others between its thoughts. */
const breathe = () => new Promise<void>((done) => setImmediate(done));

/** The other side of a run: the duo rival, or the bot rival of a solo one. */
export function otherPlayer(series: SeriesDoc, userId: ObjectId): ObjectId | null {
    return series.memberIds.find((id) => !id.equals(userId)) ?? (series.rival && !series.rival.id.equals(userId) ? series.rival.id : null);
}

export interface RivalMinder {
    /** Gets the rival ready for the set being played: packs opened, prizes claimed, decks built. One at a time per run. */
    ready(seriesId: ObjectId): Promise<void>;
    /** The deck it brings to its next match (after `ready`), and how good it plays. */
    deckFor(series: SeriesDoc): Promise<MindDeck | null>;
    /** A match is over and booked: what it learned from it, and its prize. */
    played(series: SeriesDoc, deckId: string, won: boolean, shown: number[], games: number): Promise<void>;
}

export function createRivalMinder(app: FastifyInstance): RivalMinder {
    const queues = new Map<string, Promise<void>>();
    const serial = (seriesId: ObjectId, task: () => Promise<void>): Promise<void> => {
        const id = seriesId.toHexString();
        const run = (queues.get(id) ?? Promise.resolve()).then(task, task);
        const settled = run.catch(() => undefined).finally(() => { if (queues.get(id) === settled) queues.delete(id); });
        queues.set(id, settled);
        return run;
    };

    /** Its cards by passcode, all known to the engine (an alternate artwork is taught to it by name). */
    async function cardsOf(player: SeriesPlayerDoc): Promise<Map<number, number>> {
        const owned = ownedCountsById(player.collection);
        const unknown = new Set(await app.duels.unknownCards([...owned.keys()]));
        return new Map([...owned].filter(([id]) => !unknown.has(id)));
    }

    /** How it thinks at this point of the run: by the year and the banlist of the set being played. */
    async function thinkingAt(series: SeriesDoc): Promise<Thinking> {
        const date = await dateOf(app, series);
        return { weights: WEIGHTS, rng: cryptoRng, breathe, ...(date ? { when: whenOf(date) } : {}) };
    }

    async function load(seriesId: ObjectId) {
        const series = await findSeries(app.db, seriesId);
        const player = series?.rival && (await findPlayer(app.db, seriesId, series.rival.id));
        return series?.rival && player ? { series, rival: series.rival, player } : null;
    }
    const saveMind = (player: SeriesPlayerDoc, mind: Mind, made: string | null) =>
        seriesPlayersCollection(app.db).updateOne({ _id: player._id }, { $set: { mind, mindBasis: made } });

    /** Its mind with decks for the cards it has now. */
    async function thinkAgain(seriesId: ObjectId): Promise<Mind | null> {
        const at = await load(seriesId);
        if (!at) return null;
        const thinking = await thinkingAt(at.series), made = basis(at.series, at.player, await dateOf(app, at.series)), mind = at.player.mind ?? newMind();
        if (at.player.mindBasis === made && mind.decks.length) return mind;
        const next = await rethink(await loadEngine(), mind, await cardsOf(at.player), new Set(at.series.bannedCardIds), thinking);
        await saveMind(at.player, next, made);
        return next;
    }

    async function open(seriesId: ObjectId) {
        const at = await load(seriesId);
        if (!at) return;
        const timeline = await app.catalog.timeline();
        const setIndex = resolveSetIndex(timeline, at.series.currentSetName, at.series.currentSetIndex), set = timeline[setIndex];
        if (!set) return;
        const mine = { seriesId, userId: at.rival.id, setIndex, source: 'set' as const, active: true };
        let session = await packSessions(app.db).findOne(mine);
        if (session?.stage === 'saved') return;
        const roll = async () => rollPacks(await app.catalog.cardsInSet(set.set_name), set, at.series.rules.packsPerSet);
        if (!session) {
            session = { _id: new ObjectId(), ...mine, setName: set.set_name, packs: await roll(), flipped: [], stage: 'opening', createdAt: new Date() } satisfies PackSessionDoc;
            await packSessions(app.db).insertOne(session);
        }
        // A Redoer Ticket: kept for a set that does nothing for the deck it plays.
        if (at.player.mind?.decks.length && at.player.rewards.some((r) => r.prizeId === 'redoer-ticket' && r.status === 'available')) {
            const pulled = session.packs.flat().map((p) => p.id), owned = await cardsOf(at.player);
            await app.duels.unknownCards(pulled);
            for (const id of pulled) owned.set(id, (owned.get(id) ?? 0) + 1);
            const thinking = await thinkingAt(at.series);
            const would = await rethink(await loadEngine(), at.player.mind, owned, new Set(at.series.bannedCardIds), thinking);
            if (disappointing(would, pulled)) {
                const again = await rerollSession(app.mongo, app.db, session, await roll());
                if (typeof again !== 'string') session = again;
            }
        }
        await saveSession(app.mongo, app.db, session);
    }

    /** Spins its wheels and claims what it won, each as well as it can judge. */
    async function claim(seriesId: ObjectId) {
        const kept = new Set<string>();
        for (let guard = 0; guard < 40; guard++) {
            const at = await load(seriesId);
            const reward = at?.player.rewards.find((r) => r.status === 'available' && !kept.has(r.id));
            if (!at || !reward) break;
            if (reward.prizeId === SPIN_PRIZE.id) {
                await spinReward(app.db, { series: at.series, userId: at.rival.id, rewardId: reward.id });
                continue;
            }
            const choice = await choose(at.series, at.player, reward);
            if (!choice) {
                // A ticket waits for a bad set, and an unban for a card worth freeing.
                kept.add(reward.id);
                continue;
            }
            try {
                const { kind, session, cardId } = await claimReward(app.mongo, { db: app.db, catalog: app.catalog, series: at.series, userId: at.rival.id, rewardId: reward.id, cardId: choice.cardId, printing: choice.printing });
                if (session) await saveSession(app.mongo, app.db, session);
                const about = { seriesName: at.series.name, from: duelistById(at.rival.duelist)?.name ?? 'Your rival', ...(cardId === undefined ? {} : { cardId }) };
                if (kind === 'snatch') app.notify(at.series.ownerId, 'snatched', seriesId, about);
                else if (kind === 'ban' || kind === 'unban') app.notify(at.series.ownerId, 'banlist', seriesId, { ...about, banned: kind === 'ban' });
            } catch (error) {
                if (!(error instanceof ClaimError)) throw error;
                app.log.warn({ err: error, seriesId, prize: reward.prizeId }, "the rival couldn't claim a prize");
                kept.add(reward.id);
            }
        }
        // (Left over from an opening that was stopped before its cards were put away.)
        const at = await load(seriesId);
        if (at) for (const s of await packSessions(app.db).find({ seriesId, userId: at.rival.id, stage: 'opening', source: { $ne: 'set' } }).toArray()) await saveSession(app.mongo, app.db, s);
    }

    async function choose(series: SeriesDoc, player: SeriesPlayerDoc, reward: RewardEntry): Promise<{ cardId?: number; printing?: string } | null> {
        const kind = resolvePrizeKind(reward.prizeId);
        if (kind === 'pity' || kind === 'tournament') return {};
        if (kind === 'redoer' || kind === 'spin') return null;
        const engine = await loadEngine(), mind = player.mind ?? newMind(), owned = await cardsOf(player), banned = new Set(series.bannedCardIds);
        const thinking = await thinkingAt(series);
        const pick = async (ids: number[]) => {
            const unknown = new Set(await app.duels.unknownCards(ids));
            return pickCard(engine, mind, owned, banned, ids.filter((id) => !unknown.has(id)), thinking);
        };
        const timeline = await app.catalog.timeline(), setDates = await app.catalog.setDates();
        const anchor = timeline[resolveSetIndex(timeline, reward.wonFromPackName, reward.wonFromSetIndex)];
        if (!anchor) return null;
        if (kind === 'unban') {
            const cardId = pickUnban(engine, mind, owned, series.bannedCardIds, WEIGHTS, thinking.when);
            return cardId === null ? null : { cardId };
        }
        if (kind === 'snatch') {
            const theirs = await findPlayer(app.db, series._id, series.ownerId);
            const keys = Object.entries(theirs?.collection ?? {}).filter(([, n]) => n > 0).map(([key]) => ({ key, id: parseCollectionKey(key)?.id }));
            const cardId = await pick(keys.flatMap((k) => (k.id === undefined ? [] : [k.id])));
            const printing = keys.find((k) => k.id === cardId)?.key;
            return printing ? { printing } : null;
        }
        if (kind === 'ban') {
            // What it has seen of you, or else the strongest card of the set just played.
            const ids = [...new Set([...Object.keys(mind.seen).map(Number), ...(await app.catalog.cardsInSet(anchor.set_name)).map((c) => c.id)])];
            const cards = new Map((await app.catalog.cardsByIds(ids)).map((c) => [c.id, c]));
            await app.duels.unknownCards(ids);
            const cardId = pickBan(engine, mind, (id) => !banned.has(id) && !!cards.get(id) && existedByCutoff(cards.get(id)!, setDates), ids, WEIGHTS, thinking.when);
            return cardId === null ? null : { cardId };
        }
        // A wildcard takes one from the set; a Starlight one from every set so far.
        const pool = kind === 'wildcard'
            ? (await app.catalog.cardsInSet(anchor.set_name)).filter((c) => wildcardGrant(c, anchor, reward.prizeId))
            : await everyCardUpTo(anchor.tcg_date, setDates);
        const cardId = await pick(pool.map((c) => c.id));
        return cardId === null ? null : { cardId };
    }

    async function everyCardUpTo(date: string, setDates: ReadonlyMap<string, string>) {
        const names = [...setDates].filter(([, d]) => d <= date).map(([name]) => name);
        const ids = new Set<number>();
        // (Set by set: the catalog keeps those in memory, and the whole pool at once is large.)
        const cards = [];
        for (const name of names) for (const c of await app.catalog.cardsInSet(name)) if (!ids.has(c.id) && ids.add(c.id) && starlightGrant(c, date, setDates)) cards.push(c);
        return cards;
    }

    return {
        ready: (seriesId) => serial(seriesId, async () => {
            await claim(seriesId);
            await open(seriesId);
            await thinkAgain(seriesId);
        }),
        async deckFor(series) {
            const at = await load(series._id);
            return at?.player.mind ? chooseDeck(at.player.mind) : null;
        },
        played: (series, deckId, won, shown, games) => serial(series._id, async () => {
            const at = await load(series._id);
            if (!at) return;
            await saveMind(at.player, learnFrom(at.player.mind ?? newMind(), deckId, won, shown, games), null);
            await claim(series._id);
        }),
    };
}
