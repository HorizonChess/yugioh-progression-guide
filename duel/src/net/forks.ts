import createCore from 'ocgcore-wasm';
import { DuelSession, type SessionOptions } from '../session';
import { EventLog } from './events';

/*
 * Copies of a duel as it stands, for the look-ahead, without playing it again from the start: the engine keeps a duel
 * wholly in its WASM core's memory (16 MB, copied in about a millisecond), so a copy is another core given that memory,
 * plus the session's and the event log's own state. A core holds one copy at a time; cores are kept and used again.
 * (Rebuilding a duel from its answers took ~19 ms, more the longer the duel.)
 */
type Core = Awaited<ReturnType<typeof createCore>> & object;
interface Inner { module: { HEAPU8: Uint8Array; stackSave(): number; stackRestore(p: number): void; _malloc(n: number): number }; callbacks: Map<number, unknown> }
const inner = (core: object): Inner => {
    const key = Object.getOwnPropertySymbols(core).find((s) => s.description === 'OcgCoreInternal');
    const x = key && (core as Record<symbol, Inner>)[key];
    if (!x?.module?.HEAPU8) throw new Error('ocgcore-wasm has changed: its memory can\'t be copied');
    return x;
};
/** The session's own fields a copy must not take: shared or its own (session.ts SHARED), and the event log's hook. */
const NOT_COPIED = new Set(['engine', 'setup', 'options', 'core', 'show', 'apply', 'answers', 'askFor']);
/** Kept past the last byte in use, and cleared past a copy that will be copied in turn (after a guess at the hidden cards). */
const SPARE = 65536, ROOM = 2 ** 20;

export class Forks {
    private readonly free: Core[] = [];
    private readonly used = new WeakMap<DuelSession, Core>();
    /** For copies that will be copied in turn: their memory in use ends below this (cleared up to there). */
    private readonly limits = new WeakMap<DuelSession, number>();
    readonly stats = { copies: 0, ms: 0, cores: 0, mb: 0 };

    /** Makes sure `n` cores are ready (making one is asynchronous, copying isn't). */
    async ready(n: number): Promise<void> {
        while (this.free.length < n) {
            this.free.push((await createCore({ sync: true })) as Core);
            this.stats.cores++;
        }
    }

    /**
     * Where the memory in use ends: read back from the top (about a millisecond). Never remembered: other duels on the
     * same core go on meanwhile and use more, and a copy cut short of that is broken.
     */
    private endOf(duel: DuelSession, heap: Uint8Array): number {
        // (A copy's memory past its limit is left from whatever the core held before.)
        const limit = this.limits.get(duel), words = new Float64Array(heap.buffer, 0, (limit ?? heap.length) >> 3);
        let i = words.length - 1;
        while (i >= 0 && words[i] === 0) i--;
        const end = Math.min(heap.length, (i + 1) * 8 + SPARE);
        return limit && end >= limit ? heap.length : end; // (It grew past what was cleared for it: all of it.)
    }

    /** A copy of `duel` at the question it stands at; null if no core is ready. Give it back with `release`. `pattern`: it will be copied in turn. */
    copy(duel: DuelSession, options: SessionOptions, pattern = false): DuelSession | null {
        const core = this.free.pop();
        if (!core) return null;
        const t0 = performance.now();
        const from = inner((duel as unknown as { core: object }).core), to = inner(core);
        // The duel's core has grown: the copy's has to be as large.
        for (let i = 0; i < 64 && to.module.HEAPU8.length < from.module.HEAPU8.length; i++) to.module._malloc(4 * 2 ** 20);
        if (to.module.HEAPU8.length < from.module.HEAPU8.length) return null;
        const end = this.endOf(duel, from.module.HEAPU8);
        this.stats.mb = end / 2 ** 20;
        to.module.HEAPU8.set(from.module.HEAPU8.subarray(0, end));
        const limit = Math.min(end + ROOM, to.module.HEAPU8.length) & ~7;
        if (pattern) to.module.HEAPU8.fill(0, end, limit);
        to.module.stackRestore(from.module.stackSave());
        to.callbacks.clear();
        for (const [k, v] of from.callbacks) to.callbacks.set(k, v);
        const copy = new DuelSession(Object.create(duel.engine, { core: { value: core } }) as typeof duel.engine, { ...duel.setup, bots: [true, true], solo: false }, options);
        copy.loadState(Object.fromEntries(Object.entries(duel).filter(([k]) => !NOT_COPIED.has(k))));
        for (const a of duel.answers) copy.answers.push(a);
        // (The question in words is for people: nobody reads it in a copy, and it took 8% of the time.)
        (copy as unknown as { askFor: () => string }).askFor = () => '';
        const log = EventLog.of(duel);
        if (log) EventLog.attach(copy).load(log);
        this.used.set(copy, core);
        if (pattern) this.limits.set(copy, limit);
        this.stats.copies++;
        this.stats.ms += performance.now() - t0;
        return copy;
    }

    /** The copy is done with: its core can hold another. (Nothing to destroy: the next copy overwrites the memory.) */
    release(copy: DuelSession): boolean {
        const core = this.used.get(copy);
        if (!core) return false;
        this.used.delete(copy);
        this.free.push(core);
        return true;
    }
}
