// What one team sees of the board.
import { OcgLocation as L, OcgPosition as P, OcgQueryFlags as Q, type OcgQueryFlags, type OcgCardLoc } from 'ocgcore-wasm';
import type { DuelCardView, DuelSideView, DuelView, PromptCard } from '@ygo/shared';
import { deckKey } from './session-tracker';
import { FIELD_LOCATIONS, counterName, faceUp, zoneOf, lockedOf } from './session-board';
import { CARD_FLAGS, DuelSession, LINK_FLAGS, QUESTION, STATUS_DISABLED, Team } from './session';

/** The field as `team` may see it. */
export function boardView(s: DuelSession, team: Team): DuelView {
    const side = (t: Team): DuelSideView => sideView(s, t, team);
    const me = side(team), opp = side((1 - team) as Team);
    markAffected(s, { [team]: me, [1 - team]: opp } as Record<Team, DuelSideView>);
    const emz: DuelView['extraMonsters'] = [null, null];
    if (s.setup.mode === 'MR4' && s.handle) {
        for (const t of [0, 1] as const) {
            const row = s.core.duelQueryLocation(s.handle, { flags: CARD_FLAGS, controller: t, location: L.MZONE });
            for (const seq of [5, 6]) {
                const card = row[seq] ? cardView(s, row[seq]!, t, L.MZONE, seq, team) : null;
                // Sequence 5 is the left zone as team 0 sees it; the other team sees it mirrored.
                if (card) emz[t === team ? seq - 5 : 6 - seq] = { side: t === team ? 'me' : 'opp', card };
            }
        }
    }
    return {
        mode: s.setup.mode,
        turn: s.turn,
        turnPlayer: s.turnPlayer === team ? 'me' : 'opp',
        phase: s.phase,
        me,
        opp,
        extraMonsters: emz,
        chain: s.chain.map((c) => ({ code: s.show(c.code), side: c.team === team ? 'me' : 'opp', uid: c.uid, ...(c.targets?.length ? { targets: c.targets } : {}) })),
    };
}

/** Whether `owner`'s Graveyard is closed to `viewer`: the owner's Question is on the chain. */
export function graveClosed(s: DuelSession, owner: Team, viewer: Team): boolean {
    return owner !== viewer && s.chain.some((c) => c.team === owner && s.show(c.code) === QUESTION);
}

export function sideView(s: DuelSession, t: Team, viewer: Team): DuelSideView {
    const empty: DuelSideView = { name: s.setup.names[t], lp: s.lp[t], hand: [], monsters: Array<null>(5).fill(null), spells: Array<null>(5).fill(null), field: null, pendulum: [null, null], grave: [], banished: [], deck: 0, extra: 0 };
    if (!s.handle) return empty;
    const core = s.core;
    const query = (location: number) => core.duelQueryLocation(s.handle!, { flags: CARD_FLAGS, controller: t, location: location as never });
    const pile = (location: number) => {
        const cards = query(location);
        s.tracker.fit(t, location, cards.length);
        return cards.flatMap((c, i) => (c ? [cardView(s, c, t, location, i, viewer)] : []));
    };
    const mz = query(L.MZONE), sz = query(L.SZONE);
    const slot = (row: typeof mz, location: number, seq: number) => (row[seq] ? cardView(s, row[seq]!, t, location, seq, viewer) : null);
    return {
        ...empty,
        hand: pile(L.HAND),
        monsters: [0, 1, 2, 3, 4].map((s) => slot(mz, L.MZONE, s)),
        spells: [0, 1, 2, 3, 4].map((s) => slot(sz, L.SZONE, s)),
        field: slot(sz, L.SZONE, 5),
        pendulum: [slot(sz, L.SZONE, 6), slot(sz, L.SZONE, 7)],
        // Closed to the rival while s player's Question resolves: the cards are there, unnamed.
        ...(graveClosed(s, t, viewer) ? { grave: pile(L.GRAVE).map((c) => ({ uid: c.uid, code: 0, faceUp: false, defense: false })), graveHidden: true } : { grave: pile(L.GRAVE) }),
        banished: pile(L.REMOVED),
        deck: core.duelQueryCount(s.handle, t, L.DECK),
        ...(s.reversed && s.deckTop[t] ? { deckTop: s.show(s.deckTop[t]!) } : {}),
        extra: core.duelQueryCount(s.handle, t, L.EXTRA),
        // Your own Extra Deck is yours to look through; the rival's stays a face-down count.
        ...(t === viewer ? { extraCards: pile(L.EXTRA) } : {}),
        ...lockedOf(s.locked, t),
        ...(s.playerNotes[t].size ? { notes: [...s.playerNotes[t]] } : {}),
    };
}

/** Marks the cards on the field that something acts on, so the board can show it. */
export function markAffected(s: DuelSession, sides: Record<Team, DuelSideView>) {
    if (!s.handle) return;
    const core = s.core;
    const at = (t: number, location: number, seq: number): DuelCardView | null => {
        const side = sides[t as Team];
        if (location === L.MZONE) return side.monsters[seq] ?? null;
        if (location === L.SZONE) return seq < 5 ? (side.spells[seq] ?? null) : seq === 5 ? side.field : (side.pendulum[seq - 6] ?? null);
        return null;
    };
    for (const t of [0, 1] as const) {
        for (const location of [L.MZONE, L.SZONE]) {
            core.duelQueryLocation(s.handle, { flags: LINK_FLAGS, controller: t, location }).forEach((c, seq) => {
                const card = c && at(t, location, seq);
                if (!c || !card || !faceUp(c.position ?? 0)) return;
                const kinds = Object.entries(c.counters ?? {}).filter(([, n]) => n > 0);
                if (kinds.length) {
                    card.counters = kinds.reduce((a, [, n]) => a + n, 0);
                    card.counterKinds = kinds.map(([kind, count]) => ({ name: counterName(Number(kind)), count }));
                }
                if ((c.status ?? 0) & STATUS_DISABLED) card.negated = true;
                for (const target of [...(c.equipCard ? [c.equipCard] : []), ...(c.targetCards ?? [])]) {
                    const hit = at(target.controller, target.location, target.sequence);
                    if (hit && hit.uid !== card.uid && !hit.by?.some((b) => b.uid === card.uid)) (hit.by ??= []).push({ uid: card.uid, code: card.code });
                }
            });
        }
    }
}

export function cardView(s: DuelSession, c: { code?: number; position?: number; attack?: number; defense?: number; baseAttack?: number; baseDefense?: number }, controller: Team, location: number, sequence: number, viewer: Team): DuelCardView {
    const position = c.position ?? P.FACEDOWN_DEFENSE;
    const up = location === L.GRAVE || (location === L.REMOVED ? faceUp(position) : location === L.HAND ? false : faceUp(position));
    // The owner sees their own hand and Set cards; nobody sees the rival's.
    const visible = up || controller === viewer;
    const field = location === L.MZONE;
    const token = visible && c.code && s.engine.isToken(c.code) ? s.engine.name(c.code) : null;
    const uid = s.tracker.uidAt(controller, location, sequence);
    // Notes are public, but a face-down card's would give it away.
    const notes = up && location !== L.HAND ? [...(s.cardNotes.get(uid)?.values() ?? [])].filter(Boolean) : [];
    return {
        uid,
        ...(notes.length ? { notes } : {}),
        ...(token ? { token } : {}),
        ...(up && (field || location === L.SZONE) && s.turnCounts.has(uid) ? { turns: s.turnCounts.get(uid) } : {}),
        code: visible ? s.show(c.code ?? 0) : 0,
        faceUp: location === L.HAND ? controller === viewer : up,
        defense: field && (position & P.DEFENSE) !== 0,
        ...(field && up ? { atk: c.attack, def: c.defense, baseAtk: c.baseAttack, baseDef: c.baseDefense } : {}),
    };
}

/** A card's position on the field, from the engine (a question's card list doesn't carry it). */
export function positionOf(s: DuelSession, c: OcgCardLoc): number {
    const info = s.core.duelQuery(s.handle!, { flags: Q.POSITION as OcgQueryFlags, controller: c.controller as Team, location: c.location as never, sequence: c.sequence, overlaySequence: 0 });
    return info?.position ?? P.FACEDOWN_DEFENSE;
}

export function ref(s: DuelSession, c: OcgCardLoc, id: number, asker: Team): PromptCard {
    const uid = c.location !== L.DECK ? s.tracker.uidAt(c.controller, c.location, c.sequence) : undefined;
    // The rival's hidden cards (their Deck, their hand, their Set cards) stay hidden in a question,
    // unless a card showed them to you (Confiscation: "look at your opponent's hand").
    // (Deck cards have no uid: a shown one is known by its place in the Deck.)
    const hidden = c.controller !== asker && (c.location === L.DECK || c.location === L.HAND || (FIELD_LOCATIONS.has(c.location) && !faceUp(positionOf(s, c))) || (c.location === L.GRAVE && graveClosed(s, c.controller as Team, asker)));
    return {
        id, code: hidden && !s.revealed[asker].has(uid ?? deckKey(c)) ? 0 : s.show(c.code), side: c.controller === asker ? 'me' : 'opp',
        where: zoneOf(c.location, c.sequence),
        ...(uid ? { uid } : {}),
    };
}
