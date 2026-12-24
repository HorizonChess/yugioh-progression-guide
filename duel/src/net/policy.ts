import type { FeatureTable } from './data';
import { D_GLOB, D_OPT, D_TOK, GLOB_NOW, TOK_HAND, TOK_HAND_AT, TOK_LINK, TOK_NOW, TOK_OBJ, type Obs } from './obs';

/*
 * The trained net, run with ONNX Runtime: onnxruntime-web in the player's browser, onnxruntime-node in
 * tests and the lab. The runtime is handed in (`OrtLike`), so this file depends on neither. The inputs
 * are packed exactly as the self-play repo packs them (ygo-selfplay src/policy.ts), for one decision
 * or a few at a time.
 */

export interface Evaluated {
    logits: Float32Array; // [nOpt]
    value: number;
}

export interface Policy {
    readonly name: string;
    evaluate(batch: Obs[]): Promise<Evaluated[]>;
}

type Data = Float32Array | BigInt64Array;
interface TensorLike {
    readonly data: unknown;
}
interface SessionLike {
    readonly inputNames: readonly string[];
    readonly inputMetadata?: readonly unknown[];
    run(feeds: Record<string, TensorLike>): Promise<Record<string, TensorLike>>;
}
/** The part of an ONNX Runtime module used here. */
export interface OrtLike {
    Tensor: new (type: 'float32' | 'int64', data: Data, dims: readonly number[]) => TensorLike;
}

/** The width an input was built with, from the session's metadata (onnxruntime-node lists it; the web build may not). */
function inputDim(session: SessionLike, name: string, axis: number): number | undefined {
    const meta = session.inputMetadata?.find((m) => (m as { name?: string }).name === name) as { shape?: readonly (number | string)[] } | undefined;
    const d = meta?.shape?.[axis];
    return typeof d === 'number' ? d : undefined;
}

export class OnnxPolicy implements Policy {
    private readonly tokDim: number;
    private readonly cardDim: number;
    private readonly globDim: number;
    /**
     * The same net on the graphics chip, for many positions at once (look-ahead): about ten times faster there, slower for one alone.
     * With its own runtime module, whose tensors it takes. Set once it's ready.
     */
    many: { ort: OrtLike; session: SessionLike; from: number } | null = null;
    /**
     * `tokDim`/`cardDim`/`globDim`: the token, card-feature and state widths the net was built for, when the session's
     * metadata doesn't say (the web build's may not): the current ones by default.
     */
    constructor(readonly name: string, private readonly ort: OrtLike, private readonly session: SessionLike, readonly table: FeatureTable, widths: { tokDim?: number; cardDim?: number; globDim?: number } = {}) {
        this.tokDim = inputDim(session, 'tok_dyn', 2) ?? widths.tokDim ?? D_TOK;
        const before = D_TOK - TOK_NOW;
        if (![D_TOK, before, before - TOK_HAND, before - TOK_HAND - TOK_LINK, before - TOK_HAND - TOK_LINK - TOK_OBJ].includes(this.tokDim)) throw new Error(`${name}: tokens of ${this.tokDim} features, not ${D_TOK}`);
        this.globDim = inputDim(session, 'glob', 1) ?? widths.globDim ?? D_GLOB;
        if (![D_GLOB, D_GLOB - GLOB_NOW].includes(this.globDim)) throw new Error(`${name}: a state of ${this.globDim} features, not ${D_GLOB}`);
        this.cardDim = inputDim(session, 'card_feats', 1) ?? widths.cardDim ?? table.dim;
        if (this.cardDim > table.dim) throw new Error(`${name}: cards of ${this.cardDim} features, more than the table's ${table.dim}`);
    }

    async evaluate(batch: Obs[]): Promise<Evaluated[]> {
        if (!batch.length) return [];
        const many = this.many && batch.length >= this.many.from ? this.many : null, session = many ? many.session : this.session, T = (many ? many.ort : this.ort).Tensor;
        // Shapes rounded up to a few sizes (padding is masked out), as in training.
        const up = (x: number, m: number) => Math.ceil(x / m) * m;
        const b = batch.length;
        const t = up(Math.max(1, ...batch.map((o) => o.nTok)), 16);
        const n = up(Math.max(1, ...batch.map((o) => o.nOpt)), 8);
        // The batch's cards: each distinct feature row once (row 0, a hidden card, first).
        const local = new Map<number, number>([[0, 0]]);
        for (const o of batch) for (const r of o.tokRow) if (!local.has(r)) local.set(r, local.size);
        const full = this.table.dim, dim = this.cardDim;
        const cards = up(local.size, 64);
        const cardFeats = new Float32Array(cards * dim);
        for (const [row, i] of local) cardFeats.set(this.table.data.subarray(row * full, row * full + dim), i * dim);
        const cardIds = new BigInt64Array(cards);
        for (const [row, i] of local) cardIds[i] = BigInt(this.table.ids[row]!);

        const tokCard = new BigInt64Array(b * t);
        const dt = this.tokDim;
        const tokDyn = new Float32Array(b * t * dt);
        const tokMask = new Float32Array(b * t);
        const dg = this.globDim;
        const glob = new Float32Array(b * dg);
        const optFeat = new Float32Array(b * n * D_OPT);
        const optPtr = new BigInt64Array(b * n).fill(-1n);
        const optMask = new Float32Array(b * n);
        const ctxPtr = new BigInt64Array(b);
        batch.forEach((o, i) => {
            for (let k = 0; k < o.nTok; k++) {
                // A rival's hand card known from its history: hidden, to a net from before it.
                const row = dt < D_TOK - TOK_NOW && o.tokDyn[k * D_TOK + TOK_HAND_AT] === 1 ? 0 : o.tokRow[k]!;
                tokCard[i * t + k] = BigInt(local.get(row)!);
                tokMask[i * t + k] = 1;
            }
            if (dt === D_TOK) tokDyn.set(o.tokDyn, i * t * D_TOK);
            else
                for (let k = 0; k < o.nTok; k++) {
                    const src = k * D_TOK, dst = (i * t + k) * dt;
                    tokDyn.set(o.tokDyn.subarray(src, src + dt - 1), dst);
                    tokDyn[dst + dt - 1] = o.tokDyn[src + D_TOK - 1]!;
                }
            glob.set(dg === D_GLOB ? o.glob : o.glob.subarray(0, dg), i * dg);
            optFeat.set(o.optFeat, i * n * D_OPT);
            for (let k = 0; k < o.nOpt; k++) {
                optPtr[i * n + k] = BigInt(o.optPtr[k]!);
                optMask[i * n + k] = 1;
            }
            ctxPtr[i] = BigInt(o.ctxPtr);
        });
        const feeds: Record<string, TensorLike> = {
            card_feats: new T('float32', cardFeats, [cards, dim]),
            tok_card: new T('int64', tokCard, [b, t]),
            tok_dyn: new T('float32', tokDyn, [b, t, dt]),
            tok_mask: new T('float32', tokMask, [b, t]),
            glob: new T('float32', glob, [b, dg]),
            opt_feat: new T('float32', optFeat, [b, n, D_OPT]),
            opt_ptr: new T('int64', optPtr, [b, n]),
            opt_mask: new T('float32', optMask, [b, n]),
            ctx_ptr: new T('int64', ctxPtr, [b]),
            ...(session.inputNames.includes('card_ids') ? { card_ids: new T('int64', cardIds, [cards]) } : {}),
        };
        const out = await session.run(feeds);
        const logits = out.logits!.data as Float32Array;
        const value = out.value!.data as Float32Array;
        return batch.map((o, i) => ({ logits: logits.slice(i * n, i * n + o.nOpt), value: value[i]! }));
    }
}

/**
 * Samples an option from logits (softmax at `temperature`; 0 picks the best). Returns it and its log-probability.
 * `floor`: only among options whose own odds are at least this share of the best one's: a weaker player that
 * misjudges between sensible moves, but never makes one the net holds for senseless.
 */
export function sample(logits: Float32Array, rand: () => number, temperature = 1, floor = 0): { index: number; logp: number } {
    const n = logits.length;
    let max = -Infinity;
    for (const l of logits) if (l > max) max = l;
    let z = 0;
    const p = new Float64Array(n);
    for (let i = 0; i < n; i++) z += p[i] = Math.exp(logits[i]! - max);
    const logp = (i: number) => logits[i]! - max - Math.log(z);
    if (temperature === 0) {
        let best = 0;
        for (let i = 1; i < n; i++) if (logits[i]! > logits[best]!) best = i;
        return { index: best, logp: logp(best) };
    }
    let q = p;
    let zq = z;
    if (temperature !== 1 || floor > 0) {
        q = new Float64Array(n);
        zq = 0;
        for (let i = 0; i < n; i++) zq += q[i] = p[i]! < floor ? 0 : Math.exp((logits[i]! - max) / temperature);
    }
    let r = rand() * zq;
    for (let i = 0; i < n; i++) {
        r -= q[i]!;
        if (r <= 0 && q[i]! > 0) return { index: i, logp: logp(i) };
    }
    // (Rounding left a crumb: the last one it could have picked.)
    let last = n - 1;
    while (last > 0 && !(q[last]! > 0)) last--;
    return { index: last, logp: logp(last) };
}
