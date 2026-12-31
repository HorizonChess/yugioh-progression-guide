// Which card is which: ocgcore names cards by where they are, so this follows each one from place to place.
import { OcgLocation as L } from 'ocgcore-wasm';

export const PILES = [L.HAND, L.GRAVE, L.REMOVED, L.EXTRA] as const;

/**
 * A Deck card shown to a player (Painful Choice: five cards shown, the rival picks one), by where it
 * sits in the Deck: Deck cards have no lasting id, and nothing reorders the Deck between the look and
 * the pick that follows it.
 */
export const deckKey = (c: { controller: number; sequence: number }) => `deck:${c.controller}:${c.sequence}`;

/** Follows cards between zones, so a card keeps one uid as it moves (the board animates by it). */
export class Tracker {
    private n = 0;
    private slots = new Map<string, string>();
    private piles = new Map<string, string[]>();
    // (Methods, not arrow functions: a copy of the tracker, for the bot's look-ahead, must count its own.)
    fresh() {
        return `u${++this.n}`;
    }
    private isPile(location: number) {
        return (PILES as readonly number[]).includes(location);
    }
    private pile(controller: number, location: number) {
        const key = `${controller}:${location}`;
        let p = this.piles.get(key);
        if (!p) this.piles.set(key, (p = []));
        return p;
    }
    uidAt(controller: number, location: number, sequence: number): string {
        if (location === L.DECK) return this.fresh();
        if (this.isPile(location)) {
            const p = this.pile(controller, location);
            while (p.length <= sequence) p.push(this.fresh());
            return p[sequence]!;
        }
        const key = `${controller}:${location}:${sequence}`;
        let uid = this.slots.get(key);
        if (!uid) this.slots.set(key, (uid = this.fresh()));
        return uid;
    }
    private take(controller: number, location: number, sequence: number): string {
        if (location === L.DECK || !location) return this.fresh();
        if (this.isPile(location)) {
            const p = this.pile(controller, location);
            return p.splice(sequence, 1)[0] ?? this.fresh();
        }
        const key = `${controller}:${location}:${sequence}`;
        const uid = this.slots.get(key) ?? this.fresh();
        this.slots.delete(key);
        return uid;
    }
    private put(controller: number, location: number, sequence: number, uid: string) {
        if (location === L.DECK || !location) return;
        if (this.isPile(location)) this.pile(controller, location).splice(Math.min(sequence, this.pile(controller, location).length), 0, uid);
        else this.slots.set(`${controller}:${location}:${sequence}`, uid);
    }
    move(from: { controller: number; location: number; sequence: number }, to: { controller: number; location: number; sequence: number }): string {
        const uid = this.take(from.controller, from.location, from.sequence);
        this.put(to.controller, to.location, to.sequence, uid);
        return uid;
    }
    draw(controller: number, count: number) {
        const p = this.pile(controller, L.HAND);
        for (let i = 0; i < count; i++) p.push(this.fresh());
    }
    swap(a: { controller: number; location: number; sequence: number }, b: { controller: number; location: number; sequence: number }) {
        const ka = `${a.controller}:${a.location}:${a.sequence}`, kb = `${b.controller}:${b.location}:${b.sequence}`;
        const ua = this.slots.get(ka), ub = this.slots.get(kb);
        if (ub) this.slots.set(ka, ub); else this.slots.delete(ka);
        if (ua) this.slots.set(kb, ua); else this.slots.delete(kb);
    }
    /** A pile whose cards were all exchanged for others (the Graveyard swapped with the Deck): new cards, new uids. */
    renew(controller: number, location: number) {
        const p = this.pile(controller, location);
        for (let i = 0; i < p.length; i++) p[i] = this.fresh();
    }
    /** If the engine's count of a pile differs from what was tracked, believe the engine. */
    fit(controller: number, location: number, count: number) {
        const p = this.pile(controller, location);
        while (p.length < count) p.push(this.fresh());
        p.length = count;
    }
}
