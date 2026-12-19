"use client";

import { soundOn } from "@/components/packs/stage/fx";

/*
 * The sounds of the app outside the duel and the pack stage (which have their own): a soft tap for
 * a button, a page turning for the navigation, a pluck for a choice, a small chime for something
 * confirmed. All synthesised (no files), all short and quiet: they should be felt more than heard,
 * and never get in the way. Off with "Sound" in the menu's Options.
 *
 * One listener on the page gives every control its sound (components/layout/UiSound.tsx); an
 * element says which with `data-sound` ("tap", "page", "open", "pick", "confirm", "back", or "none").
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
