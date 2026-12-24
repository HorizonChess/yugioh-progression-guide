"use client";

import { asset } from "@/lib/utils";

/*
 * The background music: recorded songs (all CC0: public/sounds/CREDITS.md) for most of the app, for
 * the Bots Arena and for a duel. A place's songs play in turn, starting from a different one each
 * visit, and coming back to a place picks its song up where it was left. Whether any plays at all is
 * up to components/layout/BackgroundMusic.tsx.
 */

export type Mood = "menu" | "arena" | "duel";

/** Each place's songs, in public/sounds. (A duel borrows a boss fight's until its own are chosen.) */
export const SONGS: Record<Mood, string[]> = {
    menu: ["menu/eastern-synth", "menu/funked-up", "menu/eastern-arctic-dubstep", "menu/midnight-cruiser"],
    arena: ["arena/let-the-games-begin", "arena/action-track", "arena/the-rush"],
    duel: ["bossfight/battle-theme-a"],
};
/** Under the sounds, which are the ones that tell you something. */
const VOLUME = 0.22;
/** How long the music takes to fade away, in seconds. */
const FADE = 0.45;

/** The music for a page. */
export const moodFor = (path: string): Mood => (/^\/duel(\/|$)/.test(path) ? "duel" : /^\/bots-arena(\/|$)/.test(path) ? "arena" : "menu");

/** Where each place's music is: which song, and how far into it. */
const spots = new Map<Mood, { song: number; at: number }>();
function spotOf(mood: Mood) {
    let spot = spots.get(mood);
    if (!spot) spots.set(mood, (spot = { song: Math.floor(Math.random() * SONGS[mood].length), at: 0 }));
    return spot;
}

/**
 * One player, kept for good and streamed from (a song decoded whole would take up to 100 MB). A phone
 * lets a player go on to another song by itself only once a touch has started it.
 */
let player: { ctx: AudioContext; el: HTMLAudioElement; bus: GainNode } | null = null;
let playing: Mood | null = null;
let asked: { mood: Mood; answer: Promise<boolean> } | null = null;
let resting: ReturnType<typeof setTimeout> | undefined;

function getPlayer() {
    if (player) return player;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    // "playback": a larger buffer, so a busy page doesn't make it crackle.
    const ctx = new Ctx({ latencyHint: "playback" }), el = new Audio(), bus = ctx.createGain();
    // (Through the audio graph, since an iPhone ignores a player's own volume.)
    ctx.createMediaElementSource(el).connect(bus).connect(ctx.destination);
    bus.gain.value = 0;
    el.addEventListener("ended", () => {
        if (!playing) return;
        const spot = spotOf(playing);
        spot.song = (spot.song + 1) % SONGS[playing].length;
        spot.at = 0;
        put(el, playing);
        el.play().catch(() => (playing = null));
    });
    return (player = { ctx, el, bus });
}

/** Puts the place's song on, where it was left. */
function put(el: HTMLAudioElement, mood: Mood) {
    const { song, at } = spotOf(mood);
    el.src = asset(`/sounds/${SONGS[mood][song]}.mp3`);
    if (at) el.currentTime = at;
}

/**
 * Plays `mood`'s music from now on, fading out what was playing. Call it from a touch or a key press
 * the first time (browsers allow no sound before one); says whether it is now playing.
 */
export function playMusic(mood: Mood): Promise<boolean> {
    if (asked?.mood === mood) return asked.answer;
    const mine: { mood: Mood; answer: Promise<boolean> } = { mood, answer: Promise.resolve(false) };
    asked = mine;
    mine.answer = begin(mood, () => asked === mine).then((ok) => {
        // One that couldn't start is tried afresh next time.
        if (!ok && asked === mine) asked = null;
        return ok;
    });
    return mine.answer;
}

async function begin(mood: Mood, wanted: () => boolean): Promise<boolean> {
    try {
        const p = getPlayer();
        if (!p) return false;
        clearTimeout(resting);
        if (!p.el.paused) {
            leave();
            await new Promise((r) => setTimeout(r, FADE * 1000));
            if (!wanted()) return false;
        }
        put(p.el, mood);
        // (Both asked for before waiting on either: a phone only listens during the touch itself.)
        const awake = p.ctx.resume();
        await p.el.play();
        await awake;
        if (!wanted()) return false;
        playing = mood;
        const now = p.ctx.currentTime;
        p.bus.gain.cancelScheduledValues(now);
        p.bus.gain.setValueAtTime(0, now);
        p.bus.gain.linearRampToValueAtTime(VOLUME, now + 1.2);
        return true;
    } catch {
        return false;
    }
}

/** Fades out what's playing, remembering where it was. */
function leave() {
    if (!player || !playing) return;
    spotOf(playing).at = player.el.currentTime;
    playing = null;
    const { ctx, bus } = player, now = ctx.currentTime, level = bus.gain.value;
    bus.gain.cancelScheduledValues(now);
    bus.gain.setValueAtTime(level, now);
    bus.gain.linearRampToValueAtTime(0, now + FADE);
}

/** Fades the music out; the player rests once it has. */
export function stopMusic() {
    asked = null;
    leave();
    clearTimeout(resting);
    resting = setTimeout(() => {
        player?.el.pause();
        void player?.ctx.suspend();
    }, FADE * 1000 + 50);
}
