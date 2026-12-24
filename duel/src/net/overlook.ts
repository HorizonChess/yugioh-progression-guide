/*
 * What an easier bot doesn't notice. Weakening the net by letting it pick worse moves makes it look stupid (cards thrown
 * away, wrong targets); instead it now and then overlooks one of its Spells or Traps for a whole turn, as a beginner
 * does, and plays what it does see as well as it can. It always sees its monsters and their effects, its attacks, what
 * it may target, and the cards lying face-up. (The same file as the self-play repo's src/overlook.ts.)
 */
const SPENDS = new Set(["activate", "sset", "chain", "battle_activate"]), SPELL = 2, TRAP = 4, SPELL_ZONE = 8, FACE_UP = 5;

interface Seen { kind: string; ptr: { code?: number; location?: number; position?: number } | null }

/** A number in [0, 1) that stays the same for this card in this turn of this duel. */
function luck(salt: number, turn: number, code: number): number {
    let h = (salt ^ Math.imul(turn, 0x9e3779b1) ^ Math.imul(code, 0x85ebca6b)) | 0;
    h = Math.imul(h ^ (h >>> 16), 0x21f0aaad);
    h = Math.imul(h ^ (h >>> 15), 0x735a2d97);
    return ((h ^ (h >>> 15)) >>> 0) / 2 ** 32;
}

/**
 * The options' ratings, with those of the overlooked cards at -Infinity (never all of them). `chance`: how likely a
 * Spell or Trap is overlooked in a turn; `salt`: any number of this player's in this duel; `type`: a card's type bits.
 */
export function overlook(logits: Float32Array, options: readonly Seen[], chance: number, salt: number, turn: number, type: (code: number) => number): Float32Array {
    if (chance <= 0) return logits;
    const missed = options.map(({ kind, ptr }) => !!ptr?.code && SPENDS.has(kind) && (type(ptr.code) & (SPELL | TRAP)) !== 0
        && !(ptr.location === SPELL_ZONE && ((ptr.position ?? 0) & FACE_UP) !== 0) && luck(salt, turn, ptr.code) < chance);
    if (!missed.includes(true) || !missed.includes(false)) return logits;
    return logits.map((l, i) => (missed[i] ? -Infinity : l));
}
