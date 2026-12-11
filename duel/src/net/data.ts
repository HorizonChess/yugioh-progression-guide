import type { CardRow } from '../engine';

/*
 * What the trained bot (see netbot.ts) needs besides the engine: every card's features as the net
 * learned them, and the cards it may name when an effect asks it to declare one. Both come in one
 * file made by the self-play repo (ygo-selfplay, scripts/export-app-bot.ts), loaded with
 * `loadNetData`. The engine's card rows are handed over with `setNetCardRows`.
 *
 * The file, little-endian:
 *   "YGNB", version (u32 = 1), dim, rows (row 0 is a hidden card), pool length (u32 each);
 *   codes: i32 × (rows - 1), the passcode of rows 1..;
 *   ids: i32 × rows, each row's card identity (the net's per-card embedding);
 *   pool: i32 × pool length, the cards to try when naming a card (low, high, Spells, Traps, Extra);
 *   per row: ones (u16), others (u16), the columns that are 1 (u16 × ones), then the other non-zero
 *   columns (u16 × others) and their values (f32 × others). (A card has ~31 of 790 columns set.)
 */

/** The features of every card, by row: row 0 is a hidden card (all zeros); `rowOf(code)` gives a card's row. */
export class FeatureTable {
    readonly dim: number;
    readonly data: Float32Array;
    /** Each row's card identity (an alternate art shares its card's), for the net's per-card embedding. */
    readonly ids: Int32Array;
    private readonly rows: Map<number, number>;
    constructor(dim: number, data: Float32Array, codes: ArrayLike<number>, ids: Int32Array) {
        this.dim = dim;
        this.data = data;
        this.ids = ids;
        this.rows = new Map(Array.from(codes, (c, i) => [c, i + 1]));
        if (data.length !== (codes.length + 1) * dim || ids.length !== codes.length + 1) throw new Error('The bot\'s card table is the wrong size');
    }
    /** A card's row (0: hidden or unknown). */
    rowOf(code: number): number {
        return code ? (this.rows.get(code) ?? 0) : 0;
    }
    has(code: number): boolean {
        return this.rows.has(code);
    }
    get count(): number {
        return this.rows.size + 1;
    }
}

export interface NetData {
    table: FeatureTable;
    /** Cards to try, in order, when the bot has to name a card it hasn't seen. */
    pool: number[];
}

let current: NetData | null = null;
let cardRowsNow: Record<string, CardRow> | null = null;

/** Reads the bot's data file (see above). */
export function loadNetData(buffer: ArrayBuffer): NetData {
    const v = new DataView(buffer);
    let o = 0;
    const u32 = () => ((o += 4), v.getUint32(o - 4, true));
    if (u32() !== 0x424e4759 /* "YGNB" */) throw new Error('Not the bot\'s data file');
    if (u32() !== 1) throw new Error('The bot\'s data file is of another version');
    const dim = u32(), rows = u32(), poolLen = u32();
    const ints = (n: number) => {
        const out = new Int32Array(n);
        for (let i = 0; i < n; i++) out[i] = v.getInt32(o + i * 4, true);
        o += n * 4;
        return out;
    };
    const codes = ints(rows - 1);
    const ids = ints(rows);
    const pool = Array.from(ints(poolLen));
    const data = new Float32Array(rows * dim);
    for (let r = 0; r < rows; r++) {
        const ones = v.getUint16(o, true), others = v.getUint16(o + 2, true);
        o += 4;
        for (let k = 0; k < ones; k++) data[r * dim + v.getUint16(o + k * 2, true)] = 1;
        o += ones * 2;
        for (let k = 0; k < others; k++) data[r * dim + v.getUint16(o + k * 2, true)] = v.getFloat32(o + others * 2 + k * 4, true);
        o += others * 6;
    }
    if (o !== buffer.byteLength) throw new Error('The bot\'s data file is the wrong length');
    return { table: new FeatureTable(dim, data, codes, ids), pool };
}

/** The data the bot plays with (loadNetData's), for the card-naming helpers. */
export function useNetData(d: NetData): void {
    current = d;
}

/** The engine's card rows (its cards.json), by passcode. */
export function setNetCardRows(rows: Record<string, CardRow>): void {
    cardRowsNow = rows;
}

export function cardRows(): Record<string, CardRow> {
    if (!cardRowsNow) throw new Error('The bot has no card rows (setNetCardRows)');
    return cardRowsNow;
}

/** The pool's cards in the order to try them when naming a card. */
export function poolOrder(): number[] {
    return current?.pool ?? [];
}

/** A seeded random source (mulberry32). */
export function rng(seed = Math.floor(Math.random() * 2 ** 32)): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
