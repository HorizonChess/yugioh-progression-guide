"use client";

import { asset } from "@/lib/utils";

/*
 * The background music: a recorded track each for most of the app, the Bots Arena and a duel (all
 * CC0: public/sounds/CREDITS.md), loaded when first wanted and looped without a gap. Whether it
 * plays at all is up to components/layout/BackgroundMusic.tsx.
 */

export type Mood = "menu" | "arena" | "duel";

/**
 * How long each track is before it comes round again, in seconds. Its file carries LEAD more at both
 * ends (the track's end before its start, its start after its end), so the music is the same either
 * side of the seam, and an MP3 decoder's silence at the front isn't heard. scripts/sounds/build.py
 * makes the files and prints these.
 */
export const LOOPS: Record<Mood, number> = { menu: 86.25, arena: 123.4286, duel: 92.0548 };
/** Each track's file in public/sounds. (The arena and the duel borrow the boss fights' until theirs are chosen.) */
export const FILES: Record<Mood, string> = { menu: "menu.mp3", arena: "bossfight/boss-battle.mp3", duel: "bossfight/battle-theme-a.mp3" };
export const LEAD = 0.25;
/** Under the sounds, which are the ones that tell you something. */
const VOLUME = 0.22;

/** The track for a page. */
export const moodFor = (path: string): Mood => (/^\/duel(\/|$)/.test(path) ? "duel" : /^\/bots-arena(\/|$)/.test(path) ? "arena" : "menu");

let ctx: AudioContext | null = null;
let stopPlaying: (() => void) | null = null;
let sleeping: ReturnType<typeof setTimeout> | undefined;
/** The last track asked for. (Only one is kept: decoded, each is some 40 MB.) */
let loaded: { mood: Mood; buffer: Promise<AudioBuffer> } | null = null;

function load(c: AudioContext, mood: Mood): Promise<AudioBuffer> {
    if (loaded?.mood === mood) return loaded.buffer;
    const buffer = fetch(asset(`/sounds/${FILES[mood]}`)).then(async (r) => {
        if (!r.ok) throw new Error(`music: ${r.status}`);
        return c.decodeAudioData(await r.arrayBuffer());
    });
    const mine = (loaded = { mood, buffer });
    // One that didn't arrive is asked for again next time.
    buffer.catch(() => {
        if (loaded === mine) loaded = null;
    });
    return buffer;
}

/**
 * Plays `mood` from now on, crossfading from what was playing. Call it from a touch or a key press
 * the first time (browsers allow no sound before one, and may leave this waiting until there is one);
 * says whether this call is the one now playing.
 */
export async function playMusic(mood: Mood): Promise<boolean> {
    stopMusic();
    const mine = (stopPlaying = () => undefined);
    let buffer: AudioBuffer;
    try {
        clearTimeout(sleeping);
        if (!ctx) {
            const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
            if (!Ctx) return false;
            // "playback": a larger buffer, so a busy page doesn't make it crackle.
            ctx = new Ctx({ latencyHint: "playback" });
        }
        if (ctx.state !== "running") await ctx.resume();
        if (stopPlaying !== mine) return false;
        buffer = await load(ctx, mood);
    } catch {
        return false;
    }
    // (Stopped, or asked for another mood, while the audio was waking or the track loading.)
    if (stopPlaying !== mine) return false;
    const c = ctx, now = c.currentTime, bus = c.createGain(), track = c.createBufferSource();
    track.buffer = buffer;
    track.loop = true;
    track.loopStart = LEAD;
    track.loopEnd = LEAD + LOOPS[mood];
    bus.gain.setValueAtTime(0, now);
    bus.gain.linearRampToValueAtTime(VOLUME, now + 1.2);
    track.connect(bus).connect(c.destination);
    track.start(now, LEAD);
    stopPlaying = () => {
        const t = c.currentTime;
        bus.gain.cancelScheduledValues(t);
        bus.gain.setTargetAtTime(0, t, 0.35);
        track.stop(t + 2.4);
        track.onended = () => [track, bus].forEach((n) => n.disconnect());
    };
    return true;
}

/** Fades the music out; the audio sleeps once it has. */
export function stopMusic() {
    if (!stopPlaying) return;
    stopPlaying();
    stopPlaying = null;
    clearTimeout(sleeping);
    sleeping = setTimeout(() => void ctx?.suspend(), 2600);
}
