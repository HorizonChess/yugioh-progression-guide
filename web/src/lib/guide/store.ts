/**
 * What Yugi is saying right now. Screens hand him lines (see lines.ts) with `say`; the
 * GuideSprite on the page shows the current one, like a dialogue in old games:
 *  - lines worth hearing (pulls, results) queue up as a conversation. While more are
 *    waiting he stays and a tap on the tablet moves on; after the last he leaves by himself;
 *  - a higher-priority line (a result) cuts in, and a tip it cuts off is dropped;
 *  - tips (cards looked at, set lists) never queue behind a conversation and are
 *    rate-limited, so browsing a card list doesn't turn into a lecture;
 *  - a line isn't said twice in a visit (keys remembered in sessionStorage), a tip not again for
 *    a week (`ygo-guide-told`), and a line marked `once` (a run's news) never again for that run;
 *  - a line cut off comes back only if it hadn't been heard to the end, and only once. One with a
 *    button comes back (once) for the button, already written out;
 *  - he follows the player. A line about a card (`card`) or about something on the page
 *    (`target`), or marked `here`, belongs to the screen it was said on and is dropped when the
 *    player leaves it, as is any line already heard. While a card's close-up is open (`focus`) he
 *    only talks about that card: a tip on another card is dropped, and the rest of a conversation
 *    waits until it closes;
 *  - lines about cards never hold the player up: they move on by themselves.
 */
import { PRIORITY, type Line } from "@/lib/guide/lines";

/** `where`: the screen a line belongs to (it points at something there), if any. */
export type Spoken = Line & {
    at: number;
    where?: string;
    /** It was cut off once already and has come back. */
    back?: boolean;
    /** It comes up already written out: the player has heard the words. */
    told?: boolean;
};
/** What's on the tablet, and how many lines are waiting after it. */
export type GuideState = { line: Spoken | null; more: number };

/** Gap between two tips (card views, set lists). */
const TIP_GAP_MS = 15_000;
const SEEN_KEY = "ygo-guide-seen";
/** When each line was last said on this device (words → time), and the run news already given (`once`). */
const TOLD_KEY = "ygo-guide-told";
const ONCE_KEY = "ygo-guide-once";
/** How long a tip rests before it's said again. */
const TIP_REST_MS = 7 * 86_400_000;
const isTip = (l: Line) => l.priority <= PRIORITY.details;
/** The words he's said (so two cards sharing a note don't get it twice); the welcome's are kept apart, so a replay can forget them. */
const textKey = (l: Line) => (l.key.startsWith("welcome:") ? `text:welcome:${l.text}` : `text:${l.text}`);

let state: GuideState = { line: null, more: 0 };
let queue: Spoken[] = [];
/** Lines pointing at a screen that has something over it for now (`cover`). */
let held: Spoken[] = [];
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

/** How long a line takes to slide in and type out (GuideSprite's pace). */
const SLIDE_MS = 550;
const typedMs = (l: Line) => SLIDE_MS + l.text.length * 22;
/** How far the line on the tablet has been typed, kept here as each screen has its own Yugi: the next one carries on. */
let typed = { at: 0, letters: 0 };
const heard = (l: Spoken) => !!l.told || (typed.at === l.at && typed.letters >= l.text.length) || Date.now() - l.at >= typedMs(l);
/** Counts the times he was told to drop what's coming (`soon`): all of it, or only words on cards. */
let hushed = 0;
let cardsGone = 0;
const pathNow = () => (typeof window === "undefined" ? "" : window.location.pathname);

/** Puts the line he's on aside for another: back to the front of the queue if it should be heard again. */
function setAside(line: Spoken) {
    if (isTip(line)) return;
    // Up for less than it takes to slide in: nobody saw it.
    const shown = Date.now() - line.at >= SLIDE_MS;
    const told = heard(line);
    if (line.back && shown) {
        // Enough of it here. Never heard to the end, the road may still offer its button later.
        if (line.go && !told) unsee((k) => k === line.key || k === textKey(line));
        return;
    }
    if (told && !line.go) return;
    queue.unshift({ ...line, told, back: line.back || shown });
}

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
        sessionStorage.setItem(SEEN_KEY, JSON.stringify([...all].slice(-1000)));
    } catch {
        /* storage blocked: he may repeat himself */
    }
}

function unsee(gone: (key: string) => boolean) {
    try {
        sessionStorage.setItem(SEEN_KEY, JSON.stringify([...seen()].filter((k) => !gone(k))));
    } catch {
        /* storage blocked: nothing remembered to forget */
    }
}

/** A record of times kept on this device. */
function read(key: string): Record<string, number> {
    try {
        return (JSON.parse(localStorage.getItem(key) ?? "{}") ?? {}) as Record<string, number>;
    } catch {
        return {};
    }
}
/** Notes `id` with the time, keeping the latest `keep`. */
function note(key: string, id: string, keep: number) {
    try {
        const all = { ...read(key), [id]: Date.now() };
        const latest = Object.entries(all).sort((a, b) => b[1] - a[1]).slice(0, keep);
        localStorage.setItem(key, JSON.stringify(Object.fromEntries(latest)));
    } catch {
        /* storage blocked: he may repeat himself */
    }
}
const onceKey = (l: Line) => `${l.once}|${l.key}`;
/** Said too lately: a tip within the week, or news this run has had. */
const resting = (l: Line) => (isTip(l) && Date.now() - (read(TOLD_KEY)[l.text] ?? 0) < TIP_REST_MS) || (l.once !== undefined && onceKey(l) in read(ONCE_KEY));

export const guide = {
    /**
     * Offer a line. Returns whether he'll say it (now, or later in the conversation).
     * `asked`: the player turned to what it's about (opened the card), so it's said now,
     * in place of a tip or a word on another card, and isn't spaced out like other tips.
     */
    say(line: Line | null, { asked = false }: { asked?: boolean } = {}): boolean {
        // Keyed by moment and by words: two cards that share a note don't get it twice.
        if (!line || !enabled() || seen().has(line.key) || seen().has(textKey(line)) || resting(line)) return false;
        const now = Date.now();
        if (isTip(line) && !asked && now - lastTip < TIP_GAP_MS) return false;
        const pointing = line.card !== undefined || !!line.target || !!line.here;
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
            // Cut in; a conversation line it interrupts before it was heard comes back after it.
            setAside(current);
            publish(spoken);
        } else if (!isTip(line)) {
            queue.push(spoken);
            publish(current);
        } else return false;
        if (isTip(line)) lastTip = now;
        markSeen(line.key);
        markSeen(textKey(line));
        note(TOLD_KEY, line.text, 400);
        if (line.once !== undefined) note(ONCE_KEY, onceKey(line), 200);
        return true;
    },
    /**
     * Speaks in a moment (`say` runs after `ms`), once the page has settled. Nothing is said if the
     * player has left the screen by then or sent him off, or (`card`) the cards have left the table.
     */
    soon(say: () => void, ms: number, { card = false }: { card?: boolean } = {}) {
        const from = pathNow(), hush = hushed, gone = cardsGone;
        return setTimeout(() => {
            if (pathNow() === from && hush === hushed && !(card && gone !== cardsGone)) say();
        }, ms);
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
            setAside(current);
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
        held = held.filter(here);
        const current = state.line;
        // (One he's finished doesn't follow the player to the next screen, unless it has a button.)
        publish(current && here(current) && (current.go || !heard(current)) ? current : take());
    },
    /** Drops what he's saying, and has waiting, about cards: they've left the table (the next pack). */
    dropCards() {
        cardsGone++;
        queue = queue.filter((l) => l.card === undefined);
        const current = state.line;
        publish(current && current.card === undefined ? current : take());
    },
    /** Something opens over the whole screen (a reward's packs): lines pointing at what's under it wait until it closes (`uncover`). */
    cover() {
        const current = state.line;
        if (current?.target) {
            setAside(current);
            state = { line: null, more: 0 };
        }
        held = [...held, ...queue.filter((l) => l.target)];
        queue = queue.filter((l) => !l.target);
        publish(state.line ?? take());
    },
    uncover() {
        queue = [...queue, ...held];
        held = [];
        publish(state.line ?? take());
    },
    /** How to tell whether a line's target is on screen; a line whose target isn't is skipped. */
    presentBy(test: ((line: Line) => boolean) | null) {
        present = test;
    },
    /** Lets him say the lines keyed `prefix…` again this visit (Options: replay the welcome). */
    forget(prefix: string) {
        unsee((k) => k.startsWith(prefix) || k.startsWith(`text:${prefix}`));
    },
    /** Turned off in Options or the nav: he stops talking at once. */
    silence() {
        hushed++;
        queue = [];
        held = [];
        publish(null);
    },
    /** How many letters of `line` are on the tablet already, as it comes up (on this screen, or the one before). */
    written: (line: Spoken | null) => (!line ? 0 : line.told ? line.text.length : typed.at === line.at ? typed.letters : 0),
    /** The tablet has typed this far. */
    wrote(at: number, letters: number) {
        typed = { at, letters };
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
        held = [];
        lastAt = 0;
        lastTip = -Infinity;
        path = null;
        focus = null;
        present = null;
        publish(null);
        try {
            sessionStorage.removeItem(SEEN_KEY);
            localStorage.removeItem(TOLD_KEY);
            localStorage.removeItem(ONCE_KEY);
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
