/**
 * Yugi in the Bots Arena (data/guide/arena.json). He knows everyone on the roster: a word on
 * whoever the player picks (who they are to him, and how to duel them), a reaction when the
 * player comes back from a practice match, and after a few results a nudge up or down the
 * roster. Every function is pure but `practiceResult`, which remembers the record last seen.
 * Cards a line names are checked against that duelist's lists by scripts/guide/build.mjs.
 */
import arenaJson from "@/data/guide/arena.json";
import { PRIORITY, type Line } from "@/lib/guide/lines";

type Who = { meet: string[]; cards?: string[]; won?: string[]; lost?: string[] };
const WHO = arenaJson.who as Record<string, Who>;

export type ArenaRecord = Record<string, { won: number; lost: number; drawn: number }>;
/** Someone on the roster, as the lines name them, weakest first. */
export type RosterEntry = { id: string; name: string; label: string };

const pick = <T,>(options: readonly T[], seed: number): T => options[Math.abs(seed) % options.length]!;
const fill = (text: string, vars: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
/** Their tablet on the roster (BotsArena's tiles are labelled by name). */
const tileOf = (label: string) => `.op-tile[aria-label="${label}"]`;

/** Picking an opponent: who they are, and how to duel them. `who`: a duelist's id, "bot" or "solo". */
export function meetLine(who: string, seed = 0): Line | null {
    const lines = WHO[who]?.meet;
    return lines?.length ? { key: `arena:meet:${who}`, text: pick(lines, seed), mood: "neutral", priority: PRIORITY.details, here: true } : null;
}

/** Choosing a duelist's competitive build for the first time. */
export function competitiveLine(name: string): Line {
    return { key: "arena:competitive", text: fill(arenaJson.competitive, { name }), mood: "neutral", priority: PRIORITY.details, here: true };
}

/** No deck of their own of a legal size yet: two can be borrowed, and there's the way to the deck builder. Said once to a run. */
export function noDeckLine(run?: string): Line {
    return { key: "arena:no-deck", here: true, once: run, text: arenaJson.noDeck, mood: "neutral", priority: PRIORITY.pull, go: { label: "Build a deck", href: "/deck-builder" } };
}

/**
 * Back from a practice match against `who`: his word on it, then a nudge when the record asks
 * for one. Two wins and more wins than losses: the next duelist up. Two more losses than wins:
 * the one below. `roster`: the duelists, weakest first; `record`: with this match counted.
 */
export function practiceLines(who: string, won: boolean, record: ArenaRecord, roster: readonly RosterEntry[], seed = 0): Line[] {
    const theirs = WHO[who];
    const said = won ? theirs?.won : theirs?.lost;
    const { won: w = 0, lost: l = 0 } = record[who] ?? {};
    const lines: Line[] = [];
    if (said?.length) lines.push({ key: `arena:${won ? "won" : "lost"}:${who}:${w + l}`, text: pick(said, seed), mood: won ? "happy" : "sad", priority: PRIORITY.result, here: true });
    const at = roster.findIndex((r) => r.id === who);
    if (at === -1) return lines;
    const me = roster[at]!;
    const next = won ? roster[at + 1] : roster[at - 1];
    const due = won ? w >= 2 && w > l : l - w >= 2;
    // (No pointing up at someone already beaten.)
    if (next && due && !(won && record[next.id]?.won)) {
        const text = fill(pick(won ? arenaJson.tougher : arenaJson.easier, seed), { name: me.name, next: next.name, n: w });
        lines.push({ key: `arena:${won ? "tougher" : "easier"}:${who}`, text, mood: "neutral", priority: PRIORITY.result, target: tileOf(next.label) });
    }
    return lines;
}

/** A duelist's deck just won (BotsArena: "Your deck"), after his word on the match. */
export function lentLine(name: string, key: string, seed = 0): Line {
    return { key: `arena:lent:${key}`, text: fill(pick(arenaJson.lent, seed), { name }), mood: "happy", priority: PRIORITY.result, target: ".op .dl-deck" };
}

/** Whose record it is: a guest's under the plain keys, each account's under its own, so signing in or out isn't taken for a result. */
let player: string | null = null;
export const arenaPlayer = (id: string | null) => void (player = id);
const mine = (key: string) => (player ? `${key}:${player}` : key);

const LENT_KEY = "ygo-arena-decks-seen";
/**
 * The decks won since the arena was last open (`beaten`: every deck won, as `id:era`). None on the
 * first look: what was won before this browser knew of it is simply there.
 */
export function newlyLent(beaten: readonly string[]): string[] {
    try {
        const before = JSON.parse(localStorage.getItem(mine(LENT_KEY)) ?? "null") as string[] | null;
        localStorage.setItem(mine(LENT_KEY), JSON.stringify(beaten));
        return before ? beaten.filter((k) => !before.includes(k)) : [];
    } catch {
        return [];
    }
}

/** Whether the arena already knew this deck as won when it was last open (so winning it again is nothing new). */
export function alreadyLent(key: string): boolean {
    try {
        return ((JSON.parse(localStorage.getItem(mine(LENT_KEY)) ?? "null") as string[] | null) ?? []).includes(key);
    } catch {
        return false;
    }
}

const SEEN_KEY = "ygo-arena-record-seen";

/**
 * The practice match finished since the arena was last open, read off the record: whose count
 * went up by one, and whether it was a win. Null when nothing changed, on the first look, or
 * when more than one match was added (played on another device: nothing to react to now).
 */
export function practiceResult(record: ArenaRecord): { who: string; won: boolean } | null {
    let before: ArenaRecord | null = null;
    try {
        before = JSON.parse(localStorage.getItem(mine(SEEN_KEY)) ?? "null") as ArenaRecord | null;
        localStorage.setItem(mine(SEEN_KEY), JSON.stringify(record));
    } catch {
        return null;
    }
    if (!before) return null;
    const changed: { who: string; won: boolean }[] = [];
    let added = 0;
    for (const [who, now] of Object.entries(record)) {
        const was = before[who] ?? { won: 0, lost: 0, drawn: 0 };
        const dw = now.won - was.won, dl = now.lost - was.lost;
        added += Math.abs(dw) + Math.abs(dl) + Math.abs(now.drawn - was.drawn);
        if (dw === 1 || dl === 1) changed.push({ who, won: dw === 1 });
    }
    return added === 1 && changed.length === 1 ? changed[0]! : null;
}
