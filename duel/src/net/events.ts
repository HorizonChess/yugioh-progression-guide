import type { DuelEvent } from '@ygo/shared';
import { OcgMessageType as M } from 'ocgcore-wasm';
import type { DuelSession, Team } from '../session';

/*
 * What each player has seen happen in a duel, for the net's memory of earlier turns: the duel's own
 * events as that player sees them (hidden cards without codes), kept as they're made. Attach before the
 * duel starts (a duel rebuilt from its answers replays its events too).
 */

/** The events kept (others, like draws and phases, are left out: the board shows their result). */
export const EVENT_KINDS = [
    'normal', 'special', 'flip', 'set', 'activate', 'negated', 'attack', 'direct', 'attack-negated', 'destroyed',
    'to-grave', 'to-banished', 'to-hand', 'to-deck', 'damage', 'lp-gain', 'lp-cost', 'declare', 'reveal',
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export interface MemEvent {
    kind: EventKind;
    /** Done by (or happened to) the player itself. */
    mine: boolean;
    /** The card, when the player knows it (0: not known). */
    code: number;
    /** The card's uid, for an attack (its code is looked up on the board). */
    uid?: string;
    /**
     * The card it concerns as an object (EventLog.objKey: its uid and how many times it came out of a hidden place, the
     * hand or a Deck), so the net can tie the event to that card on the board. Unset when the event names no card.
     */
    obj?: string;
    /** Life Points, for damage and gains and costs. */
    amount?: number;
    /** The duel's turn when it happened. */
    turn: number;
}

const KEEP = 48;
const registry = new WeakMap<DuelSession, EventLog>();

/**
 * A summon or an activation, as one player saw it: the learner's targets for what each side will play next. Or (kind 2)
 * a removal: a card of one side taken off the field or out of the hand (to the Graveyard, banished, to the Deck, or
 * from the field back to the hand) by the other side (an effect it activated, or a battle).
 */
export interface Play {
    /** 0: a summon (Normal, Special, Flip), 1: an activation, 2: a removal. */
    kind: 0 | 1 | 2;
    /** Done by the player itself (a removal: the card removed was its own). */
    mine: boolean;
    /** The card (0: not known to this player). */
    code: number;
    turn: number;
    /** The same play in both players' lists has the same id (its order in the duel). */
    id: number;
    /** A removal's card was a monster (0), a Spell/Trap (1), in the hand (2). */
    zone?: number;
}

/** A card a player knows is in the other's hand: since when (the duel's turn), and how many cards that hand gave up unseen since. */
export interface KnownCard {
    code: number;
    since: number;
    /** Cards the hand gave up unseen since it was known (Set, or into a Deck face down): this one may be among them. */
    unseen: number;
}

/**
 * One player's reading of the other's hand from what it was shown (src/obs.ts TOK_HAND): the cards it knows are there (a
 * searched card shown to it, a look at the hand, a card it saw face up go back there) and when the cards came (each draw
 * and each card added). A hand's cards can't be told apart by place (it gets shuffled), so what's known is a list.
 */
export class HandWatch {
    readonly known: KnownCard[] = [];
    /** The turn each card came, oldest first; the cards it gave up taken as the oldest, so the hand's are at least this old. */
    readonly arrivals: number[] = [];

    /**
     * One event as the watching player sees it. `seen`: the codes it has seen each card (by uid) show; `mine`: its own
     * hand's cards when it last looked (a card it gives the rival's hand, as Exchange does, it knows).
     */
    see(e: DuelEvent, turn: number, seen: Map<string, number>, mine: Map<string, number>) {
        if (e.k === 'draw') {
            if (e.side === 'opp') for (let i = 0; i < e.count; i++) this.arrivals.push(turn);
        } else if (e.k === 'move') {
            // A move's side is where the card went, not where from: a card out of a hand is out of the rival's unless it
            // was one of the player's own (`mine`, kept up as cards come into its hand).
            const fromMine = e.from === 'hand' && mine.has(e.uid);
            const myCode = fromMine ? mine.get(e.uid)! : 0;
            if (fromMine) mine.delete(e.uid);
            if (e.to === 'hand' && e.side === 'me') mine.set(e.uid, e.code);
            if (e.to === 'hand' && e.side === 'opp') {
                this.arrivals.push(turn);
                // Back from a place it was seen face up (the field, the Graveyard, banished), or given from the player's
                // own hand (a swap): known. From a Deck: only if shown.
                const code = e.code || (fromMine ? myCode : e.from !== 'deck' && e.from !== 'extra' ? seen.get(e.uid) ?? 0 : 0);
                if (code) this.known.push({ code, since: turn, unseen: 0 });
            } else if (e.from === 'hand' && !fromMine) {
                this.arrivals.shift();
                if (e.code) {
                    const i = this.known.findIndex((k) => k.code === e.code);
                    if (i >= 0) this.known.splice(i, 1);
                } else for (const k of this.known) k.unseen++;
            }
        } else if (e.k === 'reveal' && e.side === 'opp' && e.from === 'hand' && e.codes.length) {
            if (e.count >= this.arrivals.length) {
                // The whole hand: exactly these (each keeping since when it was known, if it was).
                const old = this.known.splice(0);
                for (const code of e.codes) {
                    const i = old.findIndex((k) => k.code === code);
                    this.known.push({ code, since: i >= 0 ? old.splice(i, 1)[0]!.since : turn, unseen: 0 });
                }
            } else {
                const counts = new Map<number, number>();
                for (const c of e.codes) counts.set(c, (counts.get(c) ?? 0) + 1);
                for (const [code, n] of counts) {
                    const have = this.known.filter((k) => k.code === code);
                    for (const k of have.slice(0, n)) k.unseen = 0;
                    for (let i = have.length; i < n; i++) this.known.push({ code, since: turn, unseen: 0 });
                }
            }
        }
    }

    /**
     * Fitted to the hand's real size: some cards leave a hand with no event (destroyed there, Crush Card Virus); those
     * count as cards it gave up unseen, and cards it gained unseen as come this turn. More known than the hand holds:
     * the least sure go.
     */
    fit(size: number, turn: number) {
        let lost = 0;
        while (this.arrivals.length > size) {
            this.arrivals.shift();
            lost++;
        }
        while (this.arrivals.length < size) this.arrivals.push(turn);
        if (lost) for (const k of this.known) k.unseen += lost;
        if (this.known.length > size) {
            this.known.sort((a, b) => a.unseen - b.unseen || b.since - a.since);
            this.known.length = size;
        }
    }
}

/** A card on the field as an object of its own (by uid): when it got there, its attacks and activations since. */
export interface CardStory {
    /** The turn it arrived where it is (a move onto the field). */
    arrived: number;
    /** The last turn it attacked (-1: not since it arrived). */
    attacked: number;
    /** Its activations since it arrived, and the turn of the last one and how many that turn. */
    acts: number;
    actTurn: number;
    actsThisTurn: number;
}

const FIELD_ZONES = new Set(['monster', 'spell', 'field', 'pendulum']);
/** Out of these a card is a new object: a player can't follow a card through the hand or a Deck (the engine's uids there aren't reliable either). */
const HIDDEN_FROM = new Set(['hand', 'deck', 'extra']);

/** Each player's reading of who is acting: the chain (each link's activator is the player itself?), the phase. */
interface Cause {
    chain: boolean[];
    /** Cards on the chain (or that resolved there): a Spell/Trap going to the Graveyard after it resolves isn't removed. */
    activated: Set<string>;
    phase: string;
    /** Removals waiting for the next event: a cost the removed card's own side pays for its activation isn't one. */
    pending: Omit<Play, 'id'>[];
}

const REMOVED_TO = new Set(['grave', 'banished', 'deck', 'extra']);
const zoneOfFrom = (from: string): number | null =>
    from === 'monster' ? 0 : from === 'spell' || from === 'field' || from === 'pendulum' ? 1 : from === 'hand' ? 2 : null;

export class EventLog {
    private readonly lists: [MemEvent[], MemEvent[]] = [[], []];
    /** Every play each player saw, the whole duel long (the memory above keeps only the latest events). */
    readonly plays: [Play[], Play[]] = [[], []];
    private readonly ids = [0, 0];
    private readonly total = [0, 0];
    /** Per player: each uid's times out of a hidden place (see MemEvent.obj). */
    private readonly epochs: [Map<string, number>, Map<string, number>] = [new Map<string, number>(), new Map<string, number>()];
    /** Each card on the field by uid (read off the first player's events: uids are the same for both). */
    readonly stories = new Map<string, CardStory>();
    private readonly cause: [Cause, Cause] = [0, 1].map(() => ({ chain: [], activated: new Set<string>(), phase: '', pending: [] })) as unknown as [Cause, Cause];
    /** Per player: each card's code as it last saw it shown (by uid), and its reading of the other's hand. */
    /** What lies on the field, by uid, as each player last saw it face up there: known still when it's turned face-down (but not once it has left and come back). */
    private readonly shown: [Map<string, number>, Map<string, number>] = [new Map<string, number>(), new Map<string, number>()];
    private readonly seen: [Map<string, number>, Map<string, number>] = [new Map<string, number>(), new Map<string, number>()];
    private readonly ownHand: [Map<string, number>, Map<string, number>] = [new Map<string, number>(), new Map<string, number>()];
    readonly hands: [HandWatch, HandWatch] = [new HandWatch(), new HandWatch()];

    /**
     * The attack under way: declared, and not yet stopped or fought out (the session keeps the last one until the phase
     * ends). Its cards by uid; no target: a direct attack.
     */
    battle: { team: Team; attacker: string; target?: string } | null = null;

    /** Starts keeping `duel`'s events (call before `start`). */
    static attach(duel: DuelSession): EventLog {
        const existing = registry.get(duel);
        if (existing) return existing;
        const log = new EventLog();
        const s = duel as unknown as { apply(m: unknown[]): unknown[]; eventsFor(e: unknown[], t: Team): DuelEvent[]; turn: number };
        const apply = s.apply.bind(duel), eventsFor = s.eventsFor.bind(duel);
        s.apply = (messages: unknown[]) => {
            const events = apply(messages);
            for (const m of messages as { type: number }[]) {
                if (m.type === M.ATTACK) log.battle = (duel as unknown as { attacking: EventLog['battle'] }).attacking;
                else if (m.type === M.DAMAGE_STEP_END || m.type === M.ATTACK_DISABLED || m.type === M.NEW_PHASE || m.type === M.NEW_TURN || m.type === M.SELECT_BATTLECMD) log.battle = null;
            }
            if (events.length) for (const t of [0, 1] as const) log.push(t, eventsFor(events, t), s.turn);
            return events;
        };
        registry.set(duel, log);
        return log;
    }

    /** Takes over `from`'s state (a copy of its duel, forks.ts): what changes in place is copied, the events themselves shared. */
    load(from: EventLog) {
        for (const t of [0, 1] as const) {
            this.lists[t] = [...from.lists[t]];
            this.plays[t] = [...from.plays[t]];
            this.ids[t] = from.ids[t]!;
            this.total[t] = from.total[t]!;
            this.epochs[t] = new Map(from.epochs[t]);
            this.seen[t] = new Map(from.seen[t]);
            this.shown[t] = new Map(from.shown[t]);
            this.ownHand[t] = new Map(from.ownHand[t]);
            const c = from.cause[t];
            this.cause[t] = { chain: [...c.chain], activated: new Set(c.activated), phase: c.phase, pending: c.pending.map((p) => ({ ...p })) };
            this.hands[t].known.splice(0, Infinity, ...from.hands[t].known.map((k) => ({ ...k })));
            this.hands[t].arrivals.splice(0, Infinity, ...from.hands[t].arrivals);
        }
        this.stories.clear();
        for (const [k, s] of from.stories) this.stories.set(k, { ...s });
        this.battle = from.battle;
    }

    static of(duel: DuelSession): EventLog | undefined {
        return registry.get(duel);
    }

    /** A card (by uid) as an object, as `team` follows it: the same key as the events about it since it last came out of the hand or a Deck. */
    objKey(team: Team, uid: string): string {
        return `${uid}#${this.epochs[team].get(uid) ?? 0}`;
    }

    /** How many events `team` has seen so far. */
    count(team: Team): number {
        return this.total[team]!;
    }

    /** The last `n` events `team` has seen, oldest first. */
    recent(team: Team, n: number): readonly MemEvent[] {
        return this.lists[team].slice(-n);
    }

    private push(team: Team, events: DuelEvent[], turn: number) {
        const list = this.lists[team];
        let prev: DuelEvent | null = null;
        for (const e of events) {
            if (team === 0) this.track(e, turn);
            this.hands[team].see(e, turn, this.seen[team], this.ownHand[team]);
            this.saw(team, e);
            this.removals(team, e, turn);
            if (e.k === 'move' && HIDDEN_FROM.has(String(e.from))) this.epochs[team].set(e.uid, (this.epochs[team].get(e.uid) ?? 0) + 1);
            const m = toMem(e, turn);
            if (m) {
                this.total[team]!++;
                // A Normal or Special Summon, or a Set, comes right after its card's move onto the field.
                const uid = e.k === 'move' || e.k === 'destroyed' ? e.uid : e.k === 'activate' ? e.uid : e.k === 'attack' || e.k === 'attack-negated' ? e.attacker
                    : (e.k === 'summon' || e.k === 'set') && prev?.k === 'move' && FIELD_ZONES.has(String(prev.to)) && prev.side === e.side ? prev.uid : undefined;
                if (uid) m.obj = this.objKey(team, uid);
                list.push(m);
            }
            prev = e;
            if (m && m.code && (m.kind === 'normal' || m.kind === 'special' || m.kind === 'flip' || m.kind === 'activate'))
                this.plays[team].push({ kind: m.kind === 'activate' ? 1 : 0, mine: m.mine, code: m.code, turn, id: this.ids[team]!++ });
        }
        if (list.length > KEEP * 2) list.splice(0, list.length - KEEP);
    }

    private track(e: DuelEvent, turn: number) {
        if (e.k === 'move') {
            if (FIELD_ZONES.has(String(e.to))) this.stories.set(e.uid, { arrived: turn, attacked: -1, acts: 0, actTurn: -1, actsThisTurn: 0 });
            else this.stories.delete(e.uid);
        } else if (e.k === 'activate' && e.uid) {
            const s = this.stories.get(e.uid);
            if (s) {
                s.acts++;
                s.actsThisTurn = s.actTurn === turn ? s.actsThisTurn + 1 : 1;
                s.actTurn = turn;
            }
        } else if (e.k === 'attack' && e.attacker) {
            const s = this.stories.get(e.attacker);
            if (s) s.attacked = turn;
        }
    }

    /** The codes `team` sees cards show (a card keeps its uid as it moves: seen on the field, known back in the hand). */
    private saw(team: Team, e: DuelEvent) {
        const seen = this.seen[team];
        if ((e.k === 'move' || e.k === 'reposition' || e.k === 'destroyed') && e.code) seen.set(e.uid, e.code);
        else if (e.k === 'activate' && e.uid && e.code) seen.set(e.uid, e.code);
        const shown = this.shown[team];
        if (e.k === 'move') {
            if (e.code && FIELD_ZONES.has(String(e.to))) shown.set(e.uid, e.code);
            else shown.delete(e.uid);
        } else if (e.k === 'reposition' && e.code) shown.set(e.uid, e.code);
    }

    /** What a card on the field is, if `team` has seen it face up there (0: it hasn't). */
    shownAs(team: Team, uid: string): number {
        return this.shown[team].get(uid) ?? 0;
    }

    /**
     * The hands as `team` reads them (obs.ts TOK_HAND), fitted to the rival's real hand size (`oppSize`): per rival hand
     * card, a known code (0: not known) and its features, the unknown ones first (oldest first), the known ones last;
     * and its own cards the rival knows.
     */
    handView(team: Team, mine: { uid: string; code: number }[], oppSize: number, turn: number): { opp: { code: number; f: number[] }[]; mine: KnownCard[] } {
        const w = this.hands[team];
        this.ownHand[team] = new Map(mine.map((c) => [c.uid, c.code]));
        w.fit(oppSize, turn);
        this.hands[1 - team]!.fit(mine.length, turn);
        // The surest first: seen since without a card leaving unseen, then the latest known.
        const known = [...w.known].sort((a, b) => a.unseen - b.unseen || b.since - a.since).slice(0, oppSize);
        const arr = [...w.arrivals];
        // Each known card takes an arrival: the latest one by the time it was known.
        for (const k of known) {
            let j = 0;
            for (let i = arr.length - 1; i >= 0; i--) if (arr[i]! <= k.since) { j = i; break; }
            arr.splice(j, 1);
        }
        const age = (t: number) => Math.min((turn - t) / 6, 1);
        const opp = arr.map((a) => ({ code: 0, f: [0, 0, 0, 0, age(a)] }));
        for (const k of known) opp.push({ code: k.code, f: [1, 0, age(k.since), Math.min(k.unseen / 2, 1), age(k.since)] });
        return { opp, mine: this.hands[1 - team]!.known };
    }

    /** A field card's story as token features (obs.ts TOK_OBJ), or null when it isn't known. */
    storyFeatures(uid: string, turn: number): number[] | null {
        const s = uid ? this.stories.get(uid) : undefined;
        if (!s) return null;
        return [
            s.arrived === turn ? 1 : 0,
            Math.min((turn - s.arrived) / 6, 1),
            s.attacked === turn ? 1 : 0,
            s.actTurn === turn ? Math.min(s.actsThisTurn / 2, 1) : 0,
            Math.min(s.acts / 3, 1),
        ];
    }

    /**
     * Removals, as `team` sees them. Inside a chain the card's taker is the activator of the link on top (being built or
     * resolving); outside one, a monster leaving the field in the Battle Phase was taken in battle; anything else outside
     * a chain (a Tribute, a rule) is its own side's doing. A Spell/Trap that was itself on the chain isn't removed.
     */
    private removals(team: Team, e: DuelEvent, turn: number) {
        const c = this.cause[team];
        if (e.k === 'destroyed') return;
        if (e.k === 'move') {
            const zone = zoneOfFrom(String(e.from)), to = String(e.to);
            if (zone === null || !(REMOVED_TO.has(to) || (to === 'hand' && zone !== 2)) || c.activated.has(e.uid)) return;
            const victimMine = e.side === 'me';
            const takerMine = c.chain.length ? c.chain[c.chain.length - 1]! : c.phase === 'BP' && zone === 0 ? !victimMine : victimMine;
            if (takerMine !== victimMine) c.pending.push({ kind: 2, mine: victimMine, code: e.code, turn, zone });
            return;
        }
        // The next event after a removal: the removed card's own side activating now means it was that activation's cost.
        if (c.pending.length) {
            const own = e.k === 'activate' ? e.side === 'me' : null;
            for (const p of c.pending) if (own === null || p.mine !== own) this.plays[team].push({ ...p, id: this.ids[team]!++ });
            c.pending = [];
        }
        if (e.k === 'activate') {
            c.chain.push(e.side === 'me');
            if (e.uid) c.activated.add(e.uid);
        } else if (e.k === 'resolved') c.chain.length = Math.max(0, e.link - 1);
        else if (e.k === 'phase' || e.k === 'turn') {
            c.chain = [];
            c.activated.clear();
            if (e.k === 'phase') c.phase = e.phase;
        }
    }
}

function toMem(e: DuelEvent, turn: number): MemEvent | null {
    const mine = 'side' in e ? e.side === 'me' : false;
    switch (e.k) {
        case 'summon': return { kind: e.how, mine, code: e.code, turn };
        case 'set': return { kind: 'set', mine, code: 0, turn };
        case 'activate': return { kind: 'activate', mine, code: e.code, turn };
        case 'negated': return { kind: 'negated', mine: false, code: 0, turn };
        case 'attack': return { kind: e.target ? 'attack' : 'direct', mine, code: 0, uid: e.attacker, turn };
        case 'attack-negated': return { kind: 'attack-negated', mine, code: 0, uid: e.attacker, turn };
        case 'destroyed': return { kind: 'destroyed', mine: false, code: e.code, turn };
        case 'move': {
            const to = String(e.to);
            const kind: EventKind | null = to.includes('grave') ? 'to-grave' : to.includes('banish') ? 'to-banished' : to.includes('hand') ? 'to-hand' : to.includes('deck') ? 'to-deck' : null;
            return kind ? { kind, mine, code: e.code, turn } : null;
        }
        case 'damage': return { kind: 'damage', mine, code: 0, amount: e.amount, turn };
        case 'recover': return { kind: 'lp-gain', mine, code: 0, amount: e.amount, turn };
        case 'pay': return { kind: 'lp-cost', mine, code: 0, amount: e.amount, turn };
        case 'declare': return { kind: 'declare', mine, code: e.code ?? 0, turn };
        case 'reveal': return e.codes.length ? { kind: 'reveal', mine, code: e.codes[0]!, turn } : null;
        default: return null;
    }
}
