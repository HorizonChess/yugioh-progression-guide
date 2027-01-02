/**
 * Yugi's welcome (data/guide/welcome.json): a line or two the first time each screen opens,
 * and the first run's tour. The tour travels: it starts on a fresh run's road and, as the
 * player finishes each step (packs, binder, deck, duel, rewards), his next line leads to the
 * next screen with a button on his tablet. Each welcome is said once per device; Options can
 * replay them all. Nothing is marked as said while the guide is off, so turning him on later
 * still gets the welcome.
 */
import { useEffect, useSyncExternalStore } from "react";
import welcomeJson from "@/data/guide/welcome.json";
import { PRIORITY, type Line, type Mood } from "@/lib/guide/lines";
import { guide } from "@/lib/guide/store";

type Variant = "solo" | "duo" | "bot" | "guest" | "member";
type WelcomeLine = { key: string; mood: Mood; target?: string; only?: Variant; text?: string; go?: { label: string; href: string } } & Partial<Record<Variant, string>>;
type Script = { tour: { intro: WelcomeLine[]; steps: WelcomeLine[]; finish: WelcomeLine }; screens: Record<string, WelcomeLine[]> };
const SCRIPT = welcomeJson as unknown as Script;

export type WelcomeSection = "tour" | keyof typeof welcomeJson.screens;
/** Who's being welcomed: the run's mode (solo or duo) and whether they're signed in. */
export type WelcomeContext = { mode?: "solo" | "duo"; account?: "guest" | "member"; set?: string; stage?: number; packs?: number; rival?: string; /** Duels the run has played. */ duels?: number };

/** The tour's steps, in order: each is a screen he leads the player to. */
export const TOUR_STEPS = ["packs", "binder", "deck", "duel", "rewards"] as const;
export type TourStep = (typeof TOUR_STEPS)[number];

const DONE_KEY = "ygo-welcome-done";
const TOUR_KEY = "ygo-tour";

const fill = (text: string, c: WelcomeContext) =>
    text.replace(/\{(\w+)\}/g, (_, k: string) => String({ set: c.set ?? "the first set", stage: c.stage ?? 0, packs: c.packs ?? 24, rival: c.rival ?? "your rival", play: c.mode === "duo" || c.rival ? "Play" : "Record" }[k] ?? ""));

/** One scripted line for this player: its wording picked, placeholders filled. Null when it isn't for them. */
function toLine(section: string, l: WelcomeLine, c: WelcomeContext): Line | null {
    if (l.only && l.only !== c.mode && l.only !== c.account) return null;
    // (`bot`: a solo run against a bot rival. Without one, a line reads as in any solo run.)
    const text = (c.mode === "solo" && c.rival && l.bot) || (c.mode && l[c.mode]) || (c.account && l[c.account]) || l.text || l.solo || "";
    if (!text) return null;
    return {
        key: `welcome:${section}:${l.key}:${c.mode === "duo" && l.duo ? "duo" : "any"}`,
        text: fill(text, c),
        mood: l.mood,
        priority: PRIORITY.pull,
        target: l.target,
        ...(l.go ? { go: { label: fill(l.go.label, c), href: fill(l.go.href, c) } } : {}),
    };
}

/** The tour's line that leads to step `at` (or its last, past the end), numbered. */
function tourLine(at: number, c: WelcomeContext): Line | null {
    const line = toLine("tour", SCRIPT.tour.steps[at] ?? SCRIPT.tour.finish, c);
    return line && { ...line, tour: { step: Math.min(at + 1, TOUR_STEPS.length), of: TOUR_STEPS.length } };
}

/** The section's lines for this player, in order. The tour's are its opening: the intro, then the way to the packs. */
export function welcomeLines(section: WelcomeSection, c: WelcomeContext): Line[] {
    if (section === "tour") return [...SCRIPT.tour.intro.map((l) => toLine("tour", l, c)), tourLine(0, c)].filter((l): l is Line => !!l);
    return (SCRIPT.screens[section] ?? []).map((l) => toLine(section, l, c)).filter((l): l is Line => !!l);
}

/** Which welcomes this device has had: a section, plus ":duo" when its duo wording differs. */
function doneSet(): Set<string> {
    try {
        return new Set(JSON.parse(localStorage.getItem(DONE_KEY) ?? "[]") as string[]);
    } catch {
        return new Set();
    }
}
function markDone(id: string) {
    try {
        const all = doneSet();
        all.add(id);
        localStorage.setItem(DONE_KEY, JSON.stringify([...all]));
    } catch {
        /* storage blocked: he may welcome you again */
    }
}
/** The section's id for "already said": duo runs get their own tour, since it says different things. */
const doneId = (section: WelcomeSection, c: WelcomeContext) => {
    const lines = section === "tour" ? [...SCRIPT.tour.intro, ...SCRIPT.tour.steps] : SCRIPT.screens[section] ?? [];
    return c.mode === "duo" && lines.some((l) => l.duo) ? `${section}:duo` : section;
};

export function welcomed(section: WelcomeSection, c: WelcomeContext = {}): boolean {
    return doneSet().has(doneId(section, c));
}

/** Says the section's welcome if this device hasn't had it. Returns whether he started. */
export function welcome(section: WelcomeSection, c: WelcomeContext = {}): boolean {
    if (welcomed(section, c)) return false;
    const lines = welcomeLines(section, c);
    if (!lines.length || !guide.say(lines[0]!)) return false;
    guide.sayAll(lines.slice(1));
    markDone(doneId(section, c));
    return true;
}

// A replay starts the welcomes over on the screen that's already open, too.
let version = 0;
const watchers = new Set<() => void>();
const watch = (l: () => void) => {
    watchers.add(l);
    return () => void watchers.delete(l);
};

/** Options: forget every welcome and the tour, so each one plays again. */
export function replayWelcome() {
    try {
        localStorage.removeItem(DONE_KEY);
        // No run yet: the next road shown takes the tour, wherever that run stands.
        localStorage.setItem(TOUR_KEY, JSON.stringify({ run: null, step: 0 }));
    } catch {
        /* nothing to clear */
    }
    guide.forget("welcome:");
    version++;
    watchers.forEach((l) => l());
}

/** Counts replays: an effect that depends on it runs again when the welcome is replayed. */
export const useReplays = () => useSyncExternalStore(watch, () => version, () => 0);

/** Turned back on from the nav: he offers the tour again (once a visit; taking it replays every welcome). */
export function backLine(): Line {
    return {
        key: "welcome:back",
        text: "I'm back! Want me to show you around again, from the start?",
        mood: "happy",
        priority: PRIORITY.pull,
        go: { label: "Show me around", href: "/timeline", run: replayWelcome },
    };
}

/**
 * A screen's welcome, once it's `ready` (loaded, and showing what the lines point at): a
 * moment after, so the page has settled and its slide-in is done.
 */
export function useWelcome(section: WelcomeSection, ready: boolean, c: WelcomeContext = {}) {
    const { mode, account, set, stage, packs, rival } = c;
    const replays = useReplays();
    useEffect(() => {
        if (!ready) return;
        const t = setTimeout(() => welcome(section, { mode, account, set, stage, packs, rival }), 900);
        return () => clearTimeout(t);
    }, [ready, section, mode, account, set, stage, packs, rival, replays]);
}

/* ---- The tour ---------------------------------------------------------------------- */

/** Where the tour stands: the run it's walking through (none yet after a replay) and the step it's leading to. */
type TourState = { run: string | null; step: number; /** Duels the run had played when its tour began. */ duels?: number };
function tourState(): TourState | null {
    try {
        const s = JSON.parse(localStorage.getItem(TOUR_KEY) ?? "null") as TourState | null;
        return s && typeof s.step === "number" ? s : null;
    } catch {
        return null;
    }
}
function setTour(state: TourState | null) {
    try {
        if (state) localStorage.setItem(TOUR_KEY, JSON.stringify(state));
        else localStorage.removeItem(TOUR_KEY);
    } catch {
        /* storage blocked: the tour lasts this visit's lines */
    }
}

/** The step the tour is leading this run to, or null when it isn't touring it. */
export function tourStep(run: string): TourStep | null {
    const s = tourState();
    return s && s.run === run ? TOUR_STEPS[s.step] ?? null : null;
}

/**
 * The run's road is on screen. A fresh run (nothing opened or played yet) starts the tour:
 * the intro, then the way to the packs. A run already on it gets the line for the step it's at.
 */
export function tourOnRoad(run: string, c: WelcomeContext, fresh: boolean): boolean {
    if (welcomed("tour", c)) return false;
    const state = tourState();
    if (state && state.run !== null && state.run !== run) return false;
    if (!state && !fresh) {
        // An old hand on a new device: no tour for a run that's well under way.
        markDone(doneId("tour", c));
        return false;
    }
    if (!state || state.run === null) {
        const lines = welcomeLines("tour", c);
        if (!lines.length || !guide.say(lines[0]!)) return false;
        guide.sayAll(lines.slice(1));
        setTour({ run, step: 0, duels: c.duels ?? 0 });
        return true;
    }
    // A duel played in the game is booked by the server, with no word to the tour: it's past that step.
    let { step } = state;
    if (step <= TOUR_STEPS.indexOf("duel") && (c.duels ?? 0) > (state.duels ?? 0)) {
        step = TOUR_STEPS.indexOf("rewards");
        setTour({ ...state, step });
    }
    return guide.say(tourLine(step, c));
}

/**
 * The player did a step's part (saved the packs, opened the binder, saved a deck, recorded a
 * duel, reached the rewards): the tour moves past it, and he leads on to the next screen.
 * `quiet`: the game is taking them there anyway. `wait`: the tour moves on now, his line follows after that long. Doing a later step first skips the ones before.
 */
export function tourDid(step: TourStep, run: string | null | undefined, c: WelcomeContext = {}, { quiet = false, wait = 0 }: { quiet?: boolean; wait?: number } = {}) {
    const state = tourState();
    const at = TOUR_STEPS.indexOf(step);
    if (!run || !state || state.run !== run || state.step > at || welcomed("tour", c)) return;
    const next = at + 1;
    if (next >= TOUR_STEPS.length) {
        setTour(null);
        markDone(doneId("tour", c));
    } else setTour({ ...state, step: next });
    if (quiet) return;
    if (wait) guide.soon(() => guide.say(tourLine(next, c)), wait);
    else guide.say(tourLine(next, c));
}

/** "Skip tour" on his tablet: it's over, and he stops talking. */
export function skipTour() {
    setTour(null);
    markDone("tour");
    markDone("tour:duo");
    guide.silence();
}
