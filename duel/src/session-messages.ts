// The engine's messages, as the duel's events: each team sees its own version.
import { OcgLocation as L, OcgMessageType as M, type OcgMessage } from 'ocgcore-wasm';
import type { DuelEvent, Side } from '@ygo/shared';
import { deckKey } from './session-tracker';
import { ATTRIBUTES, RACES, bitNames, faceUp, phaseOf, zoneOf } from './session-board';
import { DuelSession, NEW_MOMENT, Team, TeamEvent } from './session';

/** Updates what the server tracks from the engine's messages; returns events (with teams, not sides). */
export function apply(s: DuelSession, messages: OcgMessage[]): TeamEvent[] {
    const out: TeamEvent[] = [];
    for (const m of messages) {
        if (NEW_MOMENT.has(m.type)) s.lastSent = null;
        switch (m.type) {
            case M.ANNOUNCE_RACE: case M.ANNOUNCE_ATTRIB: case M.ANNOUNCE_CARD: case M.ANNOUNCE_NUMBER:
                s.announcer = m.player as Team;
                break;
            case M.NEW_TURN:
                s.turn++;
                s.turnPlayer = m.player as Team;
                s.botActions = 0;
                s.uses = {};
                out.push({ k: 'turn', team: m.player as Team, turn: s.turn });
                break;
            case M.NEW_PHASE:
                s.resolved.clear();
                s.phase = phaseOf(m.phase);
                s.attacking = null;
                s.lastPlay = null;
                out.push({ k: 'phase', phase: s.phase });
                break;
            case M.HINT:
                if (m.hint_type === 3 && (m.player === 0 || m.player === 1)) {
                    s.selectHint[m.player] = s.engine.describe(m.hint);
                    s.selectHintCode[m.player] = Number(m.hint);
                    s.pickHint[m.player] = Number(m.hint);
                }
                // A declaration (Type, Attribute, card, number): the one who declared is whoever was
                // last asked to (the engine's own hint names them; a script's may name the rival).
                if (m.hint_type >= 6 && m.hint_type <= 9 && (m.player === 0 || m.player === 1)) {
                    const d = BigInt(m.hint);
                    const team = s.announcer ?? (m.player as Team);
                    s.announcer = null;
                    if (m.hint_type === 6) out.push({ k: 'declare', team, what: 'type', text: bitNames(d, RACES).join(', ') });
                    else if (m.hint_type === 7) out.push({ k: 'declare', team, what: 'attribute', text: bitNames(d, ATTRIBUTES).join(', ') });
                    else if (m.hint_type === 8) out.push({ k: 'declare', team, what: 'card', text: s.engine.name(Number(d)), code: Number(d) });
                    else out.push({ k: 'declare', team, what: 'number', text: String(d) });
                }
                break;
            case M.TOSS_COIN:
                out.push({ k: 'coin', team: m.player as Team, results: m.results, call: s.call });
                s.call = null;
                break;
            case M.TOSS_DICE:
                out.push({ k: 'dice', team: m.player as Team, results: m.results });
                break;
            case M.SHUFFLE_DECK:
                s.deckTop[m.player as Team] = s.deckNext[m.player as Team] = null;
                out.push({ k: 'shuffle', team: m.player as Team });
                break;
            case M.SWAP_GRAVE_DECK:
                // Exchange of the Spirit: the Graveyard now holds what was the Deck (its count is fit
                // when it's next shown), none of the cards it held. The board draws the piles as they
                // are; the engine shuffles the new Deck, and says so.
                s.tracker.renew(m.player, L.GRAVE);
                s.deckTop[m.player as Team] = s.deckNext[m.player as Team] = null;
                break;
            case M.SHUFFLE_HAND:
                out.push({ k: 'hand-shuffle', team: m.player as Team });
                break;
            case M.REVERSE_DECK:
                s.reversed = !s.reversed;
                s.deckTop = [null, null];
                s.deckNext = [null, null];
                break;
            case M.DECK_TOP:
                // `count` cards from the top: 0 is the top card, 1 the one that's next once it's drawn.
                if (m.player === 0 || m.player === 1) {
                    if (m.count === 0) s.deckTop[m.player] = m.code;
                    else if (m.count === 1) s.deckNext[m.player] = m.code;
                }
                break;
            case M.DRAW:
                // One card drawn: the card under it is the top now, if the engine named it.
                s.deckTop[m.player as Team] = m.drawn.length === 1 ? s.deckNext[m.player as Team] : null;
                s.deckNext[m.player as Team] = null;
                s.tracker.draw(m.player, m.drawn.length);
                out.push({ k: 'draw', team: m.player as Team, count: m.drawn.length, ...(s.fate && m.player === s.setup.shadow?.team ? { fated: true } : {}) });
                if (m.player === s.setup.shadow?.team) s.fate = false;
                break;
            case M.SUMMONING:
            case M.SPSUMMONING:
            case M.FLIPSUMMONING:
                out.push({ k: 'summon', team: m.controller, code: m.code, how: m.type === M.SUMMONING ? 'normal' : m.type === M.FLIPSUMMONING ? 'flip' : 'special' });
                s.lastPlay = { team: m.controller as Team, k: 'summon', code: m.code, how: m.type === M.SUMMONING ? 'normal' : m.type === M.FLIPSUMMONING ? 'flip' : 'special', monster: true };
                break;
            case M.SET:
                out.push({ k: 'set', team: m.controller });
                s.lastPlay = { team: m.controller as Team, k: 'set', code: m.code, how: 'normal', monster: m.location === L.MZONE };
                break;
            case M.CHAINING: {
                const uid = m.location === L.DECK ? undefined : s.tracker.uidAt(m.controller, m.location, m.sequence);
                s.chain.push({ code: m.code, team: m.controller, uid });
                out.push({ k: 'activate', team: m.controller, code: m.code, uid, link: s.chain.length });
                break;
            }
            case M.BECOME_TARGET: {
                // Targets are chosen while a card is activated, after it joins the chain: they're the
                // newest link's. (Targets chosen as a link resolves are that link's too: it's on top then.)
                const top = s.chain[s.chain.length - 1];
                if (top) top.targets = [...(top.targets ?? []), ...m.cards.map((c) => s.tracker.uidAt(c.controller, c.location, c.sequence))];
                break;
            }
            case M.CHAIN_SOLVED: {
                const link = s.chain[m.chain_size - 1];
                if (link?.uid) s.resolved.add(link.uid);
                s.chain.length = Math.max(0, m.chain_size - 1);
                out.push({ k: 'resolved', link: m.chain_size });
                break;
            }
            case M.CHAIN_NEGATED:
            case M.CHAIN_DISABLED:
                out.push({ k: 'negated', link: m.chain_size });
                break;
            case M.CONFIRM_CARDS:
                for (const c of m.cards) {
                    // (uidAt is still asked for a Deck card: it hands out a fresh id, and the ids after it count on that.)
                    const uid = s.tracker.uidAt(c.controller, c.location, c.sequence);
                    s.revealed[m.player as Team]?.add(c.location === L.DECK ? deckKey(c) : uid);
                }
                // Shown to `m.player` (its owner knows them anyway); the board shows them too.
                if (m.cards.length) out.push({ k: 'reveal', viewer: m.player as Team, owner: m.cards[0]!.controller as Team, location: m.cards[0]!.location, codes: m.cards.map((c) => c.code) });
                break;
            case M.CONFIRM_DECKTOP:
                // Cards turned over from the top of a Deck: both players see them.
                if (m.cards.length) out.push({ k: 'reveal', viewer: null, owner: m.cards[0]!.controller as Team, location: L.DECK, codes: m.cards.map((c) => c.code) });
                break;
            case M.RANDOM_SELECTED:
                out.push({ k: 'random', uids: m.cards.map((c) => s.tracker.uidAt(c.controller, c.location, c.sequence)) });
                break;
            case M.CHAIN_END:
                s.revealed = [new Set(), new Set()];
                s.chain = [];
                break;
            case M.DAMAGE_STEP_START:
                s.damageStep = true;
                s.damageOffered = [new Set(), new Set()];
                break;
            case M.DAMAGE_STEP_END:
                s.damageStep = false;
                break;
            case M.ATTACK: {
                const a = m.card;
                s.attacking = {
                    team: a.controller as Team,
                    attacker: s.tracker.uidAt(a.controller, a.location, a.sequence),
                    ...(m.target ? { target: s.tracker.uidAt(m.target.controller, m.target.location, m.target.sequence) } : {}),
                };
                out.push({
                    k: 'attack', team: a.controller,
                    attacker: s.tracker.uidAt(a.controller, a.location, a.sequence),
                    target: m.target ? s.tracker.uidAt(m.target.controller, m.target.location, m.target.sequence) : undefined,
                });
                break;
            }
            case M.MOVE: {
                // A card that changes place starts afresh: what effects wrote on it is gone.
                if (m.from.location) {
                    const gone = s.tracker.uidAt(m.from.controller, m.from.location, m.from.sequence);
                    s.cardNotes.delete(gone);
                    s.turnCounts.delete(gone);
                }
                const fromField = m.from.location === L.MZONE || m.from.location === L.SZONE;
                const uidBefore = fromField ? s.tracker.uidAt(m.from.controller, m.from.location, m.from.sequence) : undefined;
                // A monster leaving the field for the Graveyard breaks; a spell that just resolved doesn't.
                if (uidBefore && m.to.location === L.GRAVE && (m.from.location === L.MZONE || !(s.chain.some((c) => c.uid === uidBefore) || s.resolved.has(uidBefore))))
                    out.push({ k: 'destroyed', uid: uidBefore, code: m.card, ...s.sentHow(m.to, m.card) });
                // A card leaving a Deck any other way: its top isn't known until the engine names it again.
                if (m.from.location === L.DECK) s.deckTop[m.from.controller as Team] = s.deckNext[m.from.controller as Team] = null;
                if (m.to.location === L.DECK) s.deckTop[m.to.controller as Team] = s.deckNext[m.to.controller as Team] = null;
                if (m.from.location === L.MZONE && m.to.location === L.GRAVE) s.lastSent = { team: m.from.controller as Team, code: m.card };
                const uid = s.tracker.move(m.from, m.to);
                out.push({
                    k: 'move', uid, code: m.card, team: (m.to.location ? m.to.controller : m.from.controller) as Team,
                    from: zoneOf(m.from.location, m.from.sequence), to: zoneOf(m.to.location, m.to.sequence),
                    public: faceUp(m.to.position) && m.to.location !== L.HAND && m.to.location !== L.DECK,
                });
                break;
            }
            case M.SWAP:
                s.tracker.swap(m.card1, m.card2);
                break;
            case M.ATTACK_DISABLED:
                // The attack declared last is stopped: say so, and whose it was.
                if (s.attacking) out.push({ k: 'attack-negated', team: s.attacking.team, attacker: s.attacking.attacker });
                break;
            case M.FIELD_DISABLED:
                s.locked = m.field_mask;
                break;
            case M.CARD_HINT: {
                const uid = s.tracker.uidAt(m.controller, m.location, m.sequence);
                if (m.card_hint === 1) {
                    s.turnCounts.set(uid, Number(m.description));
                    break;
                }
                const notes = s.cardNotes.get(uid) ?? new Map<string, string>();
                const d = m.description;
                if (m.card_hint === 2) notes.set('card', s.engine.name(Number(d)));
                else if (m.card_hint === 3) notes.set('type', bitNames(d, RACES).join(', '));
                else if (m.card_hint === 4) notes.set('attribute', bitNames(d, ATTRIBUTES).join(', '));
                else if (m.card_hint === 5) notes.set('number', String(d));
                else if (m.card_hint === 6) notes.set(`desc:${d}`, s.engine.describe(d));
                else if (m.card_hint === 7) notes.delete(`desc:${d}`);
                s.cardNotes.set(uid, notes);
                break;
            }
            case M.PLAYER_HINT:
                if (m.player === 0 || m.player === 1) {
                    if (m.player_hint === 6) s.playerNotes[m.player].add(s.engine.describe(m.description));
                    else if (m.player_hint === 7) s.playerNotes[m.player].delete(s.engine.describe(m.description));
                }
                break;
            case M.POS_CHANGE:
                out.push({ k: 'reposition', uid: s.tracker.uidAt(m.controller, m.location, m.sequence), code: m.code, public: faceUp(m.position) });
                break;
            case M.DAMAGE:
                s.lp[m.player as Team] = Math.max(0, s.lp[m.player as Team] - m.amount);
                out.push({ k: 'damage', team: m.player as Team, amount: m.amount });
                break;
            case M.PAY_LPCOST:
                s.lp[m.player as Team] = Math.max(0, s.lp[m.player as Team] - m.amount);
                out.push({ k: 'pay', team: m.player as Team, amount: m.amount });
                break;
            case M.RECOVER:
                s.lp[m.player as Team] += m.amount;
                out.push({ k: 'recover', team: m.player as Team, amount: m.amount });
                break;
            case M.LPUPDATE:
                // Set outright by an effect (Reversal Quiz): no damage or gain to show, so it's its own event.
                if (s.lp[m.player as Team] !== m.lp) out.push({ k: 'lp', team: m.player as Team, lp: m.lp, was: s.lp[m.player as Team] });
                s.lp[m.player as Team] = m.lp;
                break;
            case M.WIN:
                s.result = { winner: m.player === 0 || m.player === 1 ? (m.player as Team) : null, reason: s.engine.victoryReason(m.reason) };
                out.push({ k: 'win', team: s.result.winner, reason: s.result.reason });
                break;
            default:
                break;
        }
    }
    for (const e of out) {
        if (e.k === 'turn') s.lastActor = null;
        if ((e.k === 'summon' || e.k === 'set' || e.k === 'attack' || e.k === 'activate') && 'team' in e) s.lastActor = e.team;
    }
    return out;
}

export function eventsFor(s: DuelSession, events: TeamEvent[], team: Team): DuelEvent[] {
    const side = (t: Team | null): Side => (t === team ? 'me' : 'opp');
    return events.map((e): DuelEvent => {
        switch (e.k) {
            case 'turn': return { k: 'turn', side: side(e.team), turn: e.turn };
            case 'draw': return { k: 'draw', side: side(e.team), count: e.count, ...(e.fated ? { fated: true } : {}) };
            case 'shuffle': return { k: 'shuffle', side: side(e.team) };
            case 'hand-shuffle': return { k: 'hand-shuffle', side: side(e.team) };
            case 'coin': return { k: 'coin', side: side(e.team), results: e.results.map((h) => (h ? 'heads' : 'tails')), ...(e.call ? { call: { side: side(e.call.team), heads: e.call.heads } } : {}) };
            case 'dice': return { k: 'dice', side: side(e.team), results: e.results };
            case 'summon': return { k: 'summon', side: side(e.team), code: s.show(e.code), how: e.how };
            case 'set': return { k: 'set', side: side(e.team) };
            case 'activate': return { k: 'activate', side: side(e.team), code: s.show(e.code), uid: e.uid, link: e.link };
            case 'attack': return { k: 'attack', side: side(e.team), attacker: e.attacker, target: e.target };
            case 'reveal': {
                const sees = e.viewer === null || e.viewer === team || e.owner === team;
                return { k: 'reveal', side: side(e.owner), by: e.viewer === null ? null : side(e.viewer), from: zoneOf(e.location, 0), codes: sees ? e.codes.map((c) => s.show(c)) : [], count: e.codes.length };
            }
            case 'random': return { k: 'random', uids: e.uids };
            case 'declare': return { k: 'declare', side: side(e.team), what: e.what, text: e.text, ...(e.code ? { code: s.show(e.code) } : {}) };
            case 'attack-negated': return { k: 'attack-negated', side: side(e.team), ...(e.attacker ? { attacker: e.attacker } : {}) };
            case 'move': return { k: 'move', uid: e.uid, code: e.public || e.team === team ? s.show(e.code) : 0, side: side(e.team), from: e.from, to: e.to };
            case 'reposition': return { k: 'reposition', uid: e.uid, code: e.public ? s.show(e.code) : 0 };
            case 'damage': case 'pay': case 'recover': return { k: e.k, side: side(e.team), amount: e.amount };
            case 'lp': return { k: 'lp', side: side(e.team), lp: e.lp, was: e.was };
            case 'win': return { k: 'win', side: e.team === null ? null : side(e.team), reason: e.reason };
            case 'destroyed': return { k: 'destroyed', uid: e.uid, code: s.show(e.code), ...(e.how ? { how: e.how } : {}) };
            default: return e;
        }
    });
}

/** The events as `team` may see them: sides instead of teams, hidden cards without codes. */
/** Notes the cards these events show a team's rival (see `shownBy`). */
export function noteShown(s: DuelSession, events: TeamEvent[]) {
    for (const e of events) {
        if (e.k === 'move' && e.public && e.code) s.shownBy[e.team].set(e.uid, e.code);
        else if (e.k === 'activate' && e.code) s.shownBy[e.team].set(e.uid ?? `a:${e.code}`, e.code);
        else if (e.k === 'reveal' && e.viewer !== e.owner) {
            const seen = new Map<number, number>();
            for (const code of e.codes) {
                const n = (seen.get(code) ?? 0) + 1;
                seen.set(code, n);
                // The same card shown twice is one card: keyed by its code and how many of it s reveal held.
                s.shownBy[e.owner].set(`r:${code}:${n}`, code);
            }
        }
    }
}
