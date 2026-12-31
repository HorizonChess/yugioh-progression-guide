// A deep copy of a session's state, for the bot's look-ahead.

export const SHARED = new Set(['engine', 'setup', 'options', 'core', 'show']), AS_IS = new Set(['handle']);

/** A deep copy of plain data and class instances (kept as their class), sharing functions. */
export function copyOf<T>(v: T, seen = new Map<unknown, unknown>()): T {
    if (typeof v !== 'object' || v === null) return v;
    if (seen.has(v)) return seen.get(v) as T;
    let out: unknown;
    if (v instanceof Map) {
        const m = new Map<unknown, unknown>();
        seen.set(v, m);
        for (const [k, x] of v) m.set(copyOf(k, seen), copyOf(x, seen));
        out = m;
    } else if (v instanceof Set) {
        const s = new Set<unknown>();
        seen.set(v, s);
        for (const x of v) s.add(copyOf(x, seen));
        out = s;
    } else if (Array.isArray(v)) {
        const a: unknown[] = [];
        seen.set(v, a);
        for (const x of v) a.push(copyOf(x, seen));
        out = a;
    } else if (ArrayBuffer.isView(v)) {
        out = (v as unknown as Uint8Array).slice();
    } else {
        const o = Object.create(Object.getPrototypeOf(v) as object | null) as Record<PropertyKey, unknown>;
        seen.set(v, o);
        for (const k of Reflect.ownKeys(v)) o[k] = copyOf((v as Record<PropertyKey, unknown>)[k], seen);
        out = o;
    }
    return out as T;
}
