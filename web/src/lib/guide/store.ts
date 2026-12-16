/**
 * What Yugi is saying right now. Screens hand him lines (see lines.ts) with `say`; the
 * GuideSprite on the page shows the current one, like a dialogue in old games:
 *  - lines worth hearing (pulls, results) queue up as a conversation. While more are
 *    waiting he stays and a tap on the tablet moves on; after the last he leaves by himself;
 *  - a higher-priority line (a result) cuts in, and a tip it cuts off is dropped;
 *  - tips (cards looked at, set lists) never queue behind a conversation and are
 *    rate-limited, so browsing a card list doesn't turn into a lecture;
 *  - a line isn't said twice in a visit (keys remembered in sessionStorage);
 *  - he follows the player. A line about a card (`card`) or about something on the page
 *    (`target`) belongs to the screen it was said on and is dropped when the player leaves
 *    it. While a card's close-up is open (`focus`) he only talks about that card: a tip on
 *    another card is dropped, and the rest of a conversation waits until it closes;
 *  - lines about cards never hold the player up: they move on by themselves.
 */
import { PRIORITY, type Line } from "@/lib/guide/lines";

/** `where`: the screen a line belongs to (it points at something there), if any. */
export type Spoken = Line & { at: number; where?: string };
/** What's on the tablet, and how many lines are waiting after it. */
export type GuideState = { line: Spoken | null; more: number };

/** Gap between two tips (card views, set lists). */
const TIP_GAP_MS = 15_000;
const SEEN_KEY = "ygo-guide-seen";
const isTip = (l: Line) => l.priority <= PRIORITY.details;
/** The words he's said (so two cards sharing a note don't get it twice); the welcome's are kept apart, so a replay can forget them. */
const textKey = (l: Line) => (l.key.startsWith("welcome:") ? `text:welcome:${l.text}` : `text:${l.text}`);

let state: GuideState = { line: null, more: 0 };
let queue: Spoken[] = [];
let lastTip = -Infinity;
let lastAt = 0;
let expiry: ReturnType<typeof setTimeout> | undefined;
/** The screen the player is on, and the card whose close-up is open. */
let path: string | null = null;
let focus: number | null = null;
/** The active run's stage, for his word on a card opened anywhere (a card's worth depends on what's out by then). */
let stage = 0;
/** Whether what a line points at is on screen (set by the page's Yugi; unset, everything is). */
let present: ((line: Line) => boolean) | null = null;
const listeners = new Set<() => void>();

/** A line that waits for a tap when more follow: the welcome and results, not a word on a card. */
export const waitsForTap = (l: Line) => l.card === undefined;
/** A line he can say now: with a card open, only one about that card. */
const fits = (l: Line) => focus === null || l.card === focus;
/** A fresh stamp for a line going up (two in the same millisecond still differ). */
const stamp = () => (lastAt = Math.max(Date.now(), lastAt + 1));

/** Publish the current line and queue. A line clears itself in time even if no Yugi is on the page to say it. */
function publish(line: Spoken | null) {
    const more = queue.filter(fits).length;
    // Re-armed on every change: a line that gains lines behind it waits for a tap (up to two minutes) instead of timing out.
    clearTimeout(expiry);
    if (line) expiry = setTimeout(() => guide.done(line.at), more && waitsForTap(line) ? 120_000 : 4_000 + line.text.length * 55 + (line.go ? 8_000 : 0));
    state = { line, more };
    listeners.forEach((l) => l());
}

/** The next line he can say, taken off the queue. One whose target has left the screen is dropped. */
function take(): Spoken | null {
    for (let i = 0; i < queue.length; i++) {
        const line = queue[i]!;
        if (!fits(line)) continue;
        queue.splice(i--, 1);
        if (present && !present(line)) continue;
        return { ...line, at: stamp() };
    }
    return null;
}

/** Off in Options (or the nav's Yugi button): read from the same setting the menu writes. */
const enabled = () => {
    try {
        return localStorage.getItem("ygo-guide") !== "off";
    } catch {
        return true;
    }
};

function seen(): Set<string> {
    try {
        return new Set(JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? "[]") as string[]);
    } catch {
        return new Set();
    }
}
function markSeen(key: string) {
    try {
        const all = seen();
        all.add(key);
        sessionStorage.setItem(SEEN_KEY, JSON.stringify([...all].slice(-300)));
    } catch {
        /* storage blocked: he may repeat himself */
    }
}

export const guide = {
    /**
     * Offer a line. Returns whether he'll say it (now, or later in the conversation).
     * `asked`: the player turned to what it's about (opened the card), so it's said now,
     * in place of a tip or a word on another card, and isn't spaced out like other tips.
     */
    say(line: Line | null, { asked = false }: { asked?: boolean } = {}): boolean {
        // Keyed by moment and by words: two cards that share a note don't get it twice.
        if (!line || !enabled() || seen().has(line.key) || seen().has(textKey(line))) return false;
        const now = Date.now();
        if (isTip(line) && !asked && now - lastTip < TIP_GAP_MS) return false;
        const pointing = line.card !== undefined || !!line.target;
        const spoken: Spoken = { ...line, at: stamp(), ...(pointing && path ? { where: path } : {}) };
        const current = state.line;
        if (!fits(line)) {
            // A card is open and this isn't about it: a tip is lost, a conversation line waits.
            if (isTip(line)) return false;
            queue.push(spoken);
            publish(current);
        } else if (!current) {
            if (present && !present(line)) return false;
            publish(spoken);
        } else if (line.priority > current.priority || (asked && current.card !== undefined && current.card !== line.card) || (asked && isTip(current))) {
            // Cut in; a conversation line it interrupts comes back after it.
            if (!isTip(current)) queue.unshift(current);
            publish(spoken);
        } else if (!isTip(line)) {
            queue.push(spoken);
            publish(current);
        } else return false;
        if (isTip(line)) lastTip = now;
        markSeen(line.key);
        markSeen(textKey(line));
        return true;
    },
    /** Offer several lines as one conversation, in order. */
    sayAll(lines: Line[]) {
        for (const line of lines) guide.say(line);
    },
    /** On to the next line (a tap), or away if that was the last. `at` names the line, so a late call for an old one does nothing. */
    done(at?: number) {
        if (!state.line || (at !== undefined && state.line.at !== at)) return;
        publish(take());
    },
    /**
     * The player opened a card's close-up (`card`), or closed it (null). While it's open he
     * only talks about that card: `line`, his word on it, goes up at once; a tip on another
     * card is dropped and anything else waits for the close-up to close.
     */
    focus(card: number | null, line?: Line | null) {
        focus = card;
        const current = state.line;
        if (current && !fits(current)) {
            if (!isTip(current)) queue.unshift(current);
            state = { line: null, more: 0 };
        }
        if (line && guide.say(line, { asked: true })) return;
        publish(state.line ?? take());
    },
    /** The player moved to another screen: lines that pointed at the last one go. */
    at(next: string) {
        if (next === path) return;
        path = next;
        focus = null;
        const here = (l: Spoken) => !l.where || l.where === next;
        queue = queue.filter(here);
        const current = state.line;
        publish(current && here(current) ? current : take());
    },
    /** Drops what he's saying, and has waiting, about cards: they've left the table (the next pack). */
    dropCards() {
        queue = queue.filter((l) => l.card === undefined);
        const current = state.line;
        publish(current && current.card === undefined ? current : take());
    },
    /** How to tell whether a line's target is on screen; a line whose target isn't is skipped. */
    presentBy(test: ((line: Line) => boolean) | null) {
        present = test;
    },
    /** Lets him say the lines keyed `prefix…` again this visit (Options: replay the welcome). */
    forget(prefix: string) {
        try {
            const keep = [...seen()].filter((k) => !k.startsWith(prefix) && !k.startsWith(`text:${prefix}`));
            sessionStorage.setItem(SEEN_KEY, JSON.stringify(keep));
        } catch {
            /* storage blocked: nothing remembered to forget */
        }
    },
    /** Turned off in Options or the nav: he stops talking at once. */
    silence() {
        queue = [];
        publish(null);
    },
    /** The active run's stage (the ProgressionProvider keeps it current). */
    setStage(index: number) {
        stage = index;
    },
    stage: () => stage,
    state: () => state,
    current: () => state.line,
    subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
            listeners.delete(listener);
        };
    },
    /** Tests only. */
    reset() {
        queue = [];
        lastTip = -Infinity;
        path = null;
        focus = null;
        present = null;
        publish(null);
        try {
            sessionStorage.removeItem(SEEN_KEY);
        } catch {
            /* nothing to clear */
        }
    },
};

const EMPTY: GuideState = { line: null, more: 0 };
/** The server render's state: nobody speaking. */
export const serverState = () => EMPTY;

/** A seed for picking among a line's wordings: different each visit, steady within one render. */
export const seed = () => Math.floor(Math.random() * 1000);

// Development builds: the browser drivers read and drive the guide from the page (window.__guide).
if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
    const w = window as unknown as { __guide: typeof guide; __guideLines: unknown };
    w.__guide = guide;
    void import("@/lib/guide/lines").then((m) => (w.__guideLines = m));
}
