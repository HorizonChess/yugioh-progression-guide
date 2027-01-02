"use client";

import { soundOn } from "@/components/packs/stage/fx";
import { musicUnder } from "@/lib/music";

/*
 * The sounds of the app outside the duel and the pack stage (which have their own): a soft tap for
 * a button, a page turning for the navigation, a pluck for a choice, a small chime for something
 * confirmed. All synthesised (no files), all short and quiet: they should be felt more than heard,
 * and never get in the way. Off with "Sound" in the menu's Options.
 *
 * One listener on the page gives every control its sound (components/layout/UiSound.tsx); an
 * element says which with `data-sound` ("tap", "page", "open", "pick", "confirm", "back", or "none").
 *
 * The moments that happen once have sounds of their own (`uiMoment`): a victory and a defeat
 * recorded, the prize wheel turning and landing, a relic opening on the altar, the title's start,
 * the invitation's seal breaking. They are longer and a little fuller, but still soft.
 */

export type UiSoundName = "tap" | "page" | "open" | "pick" | "confirm" | "back";

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let noise: AudioBuffer | null = null;
let last = 0;

function audio(): AudioContext | null {
    if (typeof window === "undefined" || !soundOn()) return null;
    try {
        if (!ctx) {
            const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
            if (!Ctx) return null;
            ctx = new Ctx();
            out = ctx.createGain();
            out.gain.value = 0.5;
            // A gentle roll-off: nothing bright enough to tire the ear.
            const soft = ctx.createBiquadFilter();
            soft.type = "lowpass";
            soft.frequency.value = 5200;
            out.connect(soft).connect(ctx.destination);
            noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.3), ctx.sampleRate);
            const d = noise.getChannelData(0);
            for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        }
        if (ctx.state === "suspended") void ctx.resume();
        return ctx.state === "running" ? ctx : null;
    } catch {
        return null;
    }
}

/** A note that swells in a few milliseconds (no click) and dies away. */
function note(c: AudioContext, at: number, freq: number, dur: number, vol: number, type: OscillatorType = "triangle", to?: number) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, at);
    if (to) o.frequency.exponentialRampToValueAtTime(to, at + dur);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(out!);
    o.start(at);
    o.stop(at + dur + 0.02);
    o.onended = () => { o.disconnect(); g.disconnect(); };
}

/** A breath of filtered noise, its colour sliding from `f0` to `f1`. */
function hush(c: AudioContext, at: number, dur: number, f0: number, f1: number, vol: number, q = 1.2) {
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = noise;
    f.type = "bandpass";
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, at);
    f.frequency.exponentialRampToValueAtTime(f1, at + dur);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + dur * 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    s.connect(f).connect(g).connect(out!);
    s.start(at, Math.random() * 0.1, dur + 0.02);
    s.onended = () => { s.disconnect(); f.disconnect(); g.disconnect(); };
}

const SOUNDS: Record<UiSoundName, (c: AudioContext, t: number) => void> = {
    // A fingertip on stone: a dull knock with a grain of grit.
    tap: (c, t) => { note(c, t, 210, 0.05, 0.1, "sine", 140); hush(c, t, 0.03, 2400, 1400, 0.05); },
    // A page of papyrus turned.
    page: (c, t) => { hush(c, t, 0.16, 900, 2600, 0.07, 0.9); note(c, t + 0.02, 160, 0.06, 0.04, "sine", 120); },
    // Something opening: two soft notes up.
    open: (c, t) => { note(c, t, 520, 0.09, 0.05); note(c, t + 0.05, 780, 0.12, 0.045); },
    // A choice made: one plucked note.
    pick: (c, t) => { note(c, t, 880, 0.11, 0.055); note(c, t, 1760, 0.05, 0.015, "sine"); },
    // Done, saved, claimed: a small gold chime.
    confirm: (c, t) => { note(c, t, 660, 0.16, 0.055); note(c, t + 0.07, 990, 0.3, 0.05); note(c, t + 0.07, 1980, 0.18, 0.012, "sine"); },
    // Closing, going back: two soft notes down.
    back: (c, t) => { note(c, t, 620, 0.08, 0.04); note(c, t + 0.045, 440, 0.11, 0.04); },
};

/** Plays one of the app's sounds (silent until the player has touched the page, and with Sound off). */
export function uiSound(name: UiSoundName) {
    const c = audio();
    if (!c) return;
    // (A burst of taps is one sound, not a rattle.)
    const now = performance.now();
    if (now - last < 45) return;
    last = now;
    SOUNDS[name](c, c.currentTime + 0.005);
}

/** A struck bell: the note, an octave and a fifth above it ringing shorter, so it has some metal in it. */
function chime(c: AudioContext, at: number, freq: number, dur: number, vol: number) {
    note(c, at, freq, dur, vol, "triangle");
    note(c, at, freq * 2, dur * 0.6, vol * 0.3, "sine");
    note(c, at, freq * 3, dur * 0.35, vol * 0.12, "sine");
}

/** A low body under a moment: a drum skin, a stone settling. */
const thud = (c: AudioContext, at: number, freq: number, dur: number, vol: number) => note(c, at, freq, dur, vol, "sine", freq * 0.55);

/** The moments the music makes way for, and for how long, in seconds. */
const OVER_MUSIC: Partial<Record<UiMomentName, number>> = { victory: 1.5, defeat: 1.7, prize: 0.8, relic: 0.9 };

export type UiMomentName = "victory" | "defeat" | "prize" | "relic" | "start" | "seal" | "letter" | "chips" | "deal" | "notify" | "unlock";

const MOMENTS: Record<UiMomentName, (c: AudioContext, t: number) => void> = {
    // A win recorded: a drum, four notes climbing to a held chord, gold dust after.
    victory: (c, t) => {
        thud(c, t, 110, 0.5, 0.16);
        [523.25, 659.25, 783.99].forEach((f, i) => chime(c, t + 0.05 + i * 0.13, f, 0.5, 0.07));
        [523.25, 783.99, 1046.5, 1318.5].forEach((f) => chime(c, t + 0.46, f, 1.6, 0.05));
        thud(c, t + 0.46, 130.8, 0.9, 0.12);
        hush(c, t + 0.5, 1.2, 5200, 2600, 0.025, 0.7);
    },
    // A loss recorded: a low toll and three notes sinking, left to ring.
    defeat: (c, t) => {
        thud(c, t, 82.4, 1.1, 0.18);
        [392, 349.23, 293.66].forEach((f, i) => chime(c, t + 0.1 + i * 0.3, f, i === 2 ? 1.8 : 0.7, 0.06));
        note(c, t + 0.7, 146.83, 1.6, 0.06, "sine");
        hush(c, t, 1.3, 500, 160, 0.03, 0.8);
    },
    // The wheel stops on a prize: a bright strike and a small flourish above it.
    prize: (c, t) => {
        thud(c, t, 147, 0.35, 0.12);
        [659.25, 987.77, 1318.5].forEach((f) => chime(c, t, f, 1.1, 0.055));
        [1567.98, 1975.53, 2637].forEach((f, i) => note(c, t + 0.16 + i * 0.07, f, 0.35, 0.03, "sine"));
    },
    // A relic opens on the altar: stone grinding, then light rising out of it.
    relic: (c, t) => {
        hush(c, t, 0.5, 180, 420, 0.09, 2.5);
        thud(c, t, 70, 0.5, 0.12);
        hush(c, t + 0.3, 0.7, 1800, 6000, 0.04, 0.8);
        [783.99, 1046.5, 1567.98].forEach((f, i) => chime(c, t + 0.42 + i * 0.09, f, 0.9, 0.045));
    },
    // The title is started: a gong far off, the air after it.
    start: (c, t) => {
        thud(c, t, 98, 1.6, 0.16);
        [196, 293.66, 392].forEach((f) => chime(c, t, f, 2.2, 0.05));
        hush(c, t + 0.05, 1.4, 900, 3200, 0.025, 0.6);
    },
    // The wax seal breaks: a dry crack, crumbs falling.
    seal: (c, t) => {
        hush(c, t + 0.05, 0.05, 2600, 900, 0.16, 1.5);
        thud(c, t + 0.05, 160, 0.12, 0.1);
        [0.3, 0.36, 0.44, 0.55].forEach((d, i) => hush(c, t + d, 0.03, 3200 - i * 400, 1800, 0.05 - i * 0.008, 3));
    },
    // The letter drawn from its envelope: paper on paper.
    letter: (c, t) => { hush(c, t, 0.45, 700, 2400, 0.07, 0.8); hush(c, t + 0.3, 0.2, 2200, 1200, 0.04, 1); },
    // The three star chips, set: three small bright strikes.
    chips: (c, t) => [987.77, 1174.66, 1479.98].forEach((f, i) => { chime(c, t + i * 0.16, f, 0.5, 0.05); thud(c, t + i * 0.16, 220, 0.05, 0.05); }),
    // Three packs dealt onto the stone.
    deal: (c, t) => [0.05, 0.18, 0.31].forEach((d) => { hush(c, t + d, 0.09, 1200, 3000, 0.07, 1); thud(c, t + d + 0.07, 180, 0.06, 0.06); }),
    // Something new for you (a notification arrives): two soft notes.
    notify: (c, t) => { chime(c, t, 880, 0.35, 0.045); chime(c, t + 0.12, 1174.66, 0.5, 0.04); },
    // A deck unlocked, a set opened: a short glitter upward.
    unlock: (c, t) => [783.99, 987.77, 1174.66, 1567.98].forEach((f, i) => chime(c, t + i * 0.06, f, 0.5, 0.04)),
};

/** Plays one of the app's once-only moments (never thinned out, as taps are). */
export function uiMoment(name: UiMomentName) {
    const c = audio();
    if (!c) return;
    if (OVER_MUSIC[name]) musicUnder(OVER_MUSIC[name]);
    MOMENTS[name](c, c.currentTime + 0.01);
}

/** The eased progress (0 to 1) of a CSS cubic-bezier(x1, y1, x2, y2) at time fraction `x`. */
function eased(x: number, x1: number, y1: number, x2: number, y2: number) {
    const at = (t: number, a: number, b: number) => 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t;
    let lo = 0, hi = 1;
    for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (at(mid, x1, x2) < x) lo = mid; else hi = mid;
    }
    return at((lo + hi) / 2, y1, y2);
}

/**
 * When the prize wheel's pointer clicks over a divider, in seconds from the spin's start: the wheel
 * turns `degrees` in `ms` on the given easing, with a divider every `slice` degrees (the first
 * `offset` degrees in). While it turns too fast to tell clicks apart, they come no closer than `gap`.
 */
export function wheelClicks(degrees: number, slice: number, ms: number, ease: [number, number, number, number], offset = 0, gap = 0.045): number[] {
    const times: number[] = [];
    let next = offset > 0 ? offset : slice;
    const steps = Math.ceil(ms / 4);
    for (let i = 1; i <= steps && next <= degrees; i++) {
        const turned = degrees * eased(i / steps, ...ease);
        if (turned < next) continue;
        while (next <= turned) next += slice;
        const at = (i / steps) * (ms / 1000);
        if (!times.length || at - times[times.length - 1]! >= gap) times.push(at);
    }
    return times;
}

/** The prize wheel turning: a wooden click for each divider that passes the pointer, slowing as the wheel does. */
export function uiWheelSpin(degrees: number, slice: number, ms: number, ease: [number, number, number, number], offset = 0) {
    const c = audio();
    if (!c) return;
    const t = c.currentTime + 0.01;
    hush(c, t, Math.min(1.2, ms / 1000), 500, 1600, 0.03, 0.7); // the push
    const clicks = wheelClicks(degrees, slice, ms, ease, offset);
    clicks.forEach((at, i) => {
        // (Later clicks are further apart, so each can be fuller without the whole getting louder.)
        const slow = Math.min(1, (at - (clicks[i - 1] ?? 0)) / 0.3);
        note(c, t + at, 1500 - slow * 500, 0.03 + slow * 0.02, 0.035 + slow * 0.05, "triangle", 700);
        hush(c, t + at, 0.02, 3000, 1800, 0.02 + slow * 0.03, 2);
    });
}

/** Wakes the audio on the first touch, so the first sound isn't late (browsers keep it asleep until then). */
export const wakeUiSound = () => void audio();

/**
 * The sound a click on `target` makes, or null for none: what its `data-sound` says (its own or an
 * ancestor's), else by what it is. The duel is left alone (it has its own sounds for everything).
 */
export function soundFor(target: Element): UiSoundName | null {
    const el = target.closest("button, a[href], [role=tab], [role=radio], [role=option], [role=combobox], [role=switch], [role=checkbox], summary, input[type=checkbox], input[type=radio]");
    if (!el || el.closest(".df-arena") || (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") return null;
    const said = el.closest("[data-sound]")?.getAttribute("data-sound");
    if (said) return said === "none" ? null : (said as UiSoundName);
    if (el.matches("[role=option]")) return "pick";
    if (el.matches("[role=combobox]")) return el.getAttribute("aria-expanded") === "true" ? "back" : "open";
    if (el.matches("a[href]")) return "page";
    if (el.matches("[role=tab], [role=radio], [role=switch], [role=checkbox], input")) return "pick";
    return "tap";
}
