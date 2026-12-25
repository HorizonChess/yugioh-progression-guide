/*
 * Cards that would do nothing now. Under a face-up Royal Decree every other Trap may still be activated, and is negated
 * (Imperial Order: every other Spell): the net sees the card lying there but doesn't always draw the conclusion, and gave
 * away its Traps for nothing. (Jinzo and the like need nothing here: under them the engine doesn't offer the cards at all.)
 */
const PLAYS = new Set(['activate', 'chain', 'battle_activate']), SPELL = 2, TRAP = 4, HAND = 2, SPELL_ZONE = 8;
/** What each cancels, by type bit, while it lies face-up in a Spell & Trap Zone. */
const CANCELS = new Map([[51452091, TRAP], [61740673, SPELL]]); // Royal Decree, Imperial Order

interface Move { kind: string; ptr: { code?: number; location?: number } | null }
interface Card { code?: number | null; faceUp?: boolean; negated?: boolean }
interface Table { me: { spells: readonly (Card | null)[] }; opp: { spells: readonly (Card | null)[] }; chain?: readonly { code?: number | null }[] }

/** The options' ratings, with those of cards that would be cancelled at -Infinity (never all of them). */
export function skipCancelled(logits: Float32Array, options: readonly Move[], view: Table, type: (code: number) => number): Float32Array {
    let cancelled = 0;
    for (const c of [...view.me.spells, ...view.opp.spells]) {
        const what = c?.faceUp && !c.negated ? CANCELS.get(c.code ?? 0) : undefined;
        // (While it is itself being activated it cancels nothing yet: what is chained to it still works.)
        if (what && !view.chain?.some((l) => l.code === c!.code)) cancelled |= what;
    }
    if (!cancelled) return logits;
    // (Only what is used from the hand or the field: an effect in the Graveyard isn't touched.)
    const useless = options.map(({ kind, ptr }) => PLAYS.has(kind) && !!ptr?.code && ((ptr.location ?? 0) & (HAND | SPELL_ZONE)) !== 0 && (type(ptr.code) & cancelled) !== 0);
    if (!useless.includes(true) || !useless.includes(false)) return logits;
    return logits.map((l, i) => (useless[i] ? -Infinity : l));
}
