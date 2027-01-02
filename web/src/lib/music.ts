"use client";

import { asset } from "@/lib/utils";

/*
 * The background music: recorded songs (all CC0: public/sounds/CREDITS.md). Each place has a few,
 * which play in turn from a different one each visit, and coming back to a place picks its song up
 * where it was left. In a duel, the duelists of the Bots Arena bring songs of their own, and one
 * that can tie the record with your rival, or break a tie, has its own too: the duel's page tells
 * which with `cueDuel`. Whether any music plays at all is up to
 * components/layout/BackgroundMusic.tsx. (public/sounds/bossfight and shop wait for their features.)
 */

export type Place = "menu" | "arena" | "duel" | "decider" | `vs:${string}`;

const PLACES = {
    menu: ["menu/eastern-synth", "menu/funked-up", "menu/eastern-arctic-dubstep", "menu/midnight-cruiser"],
    arena: ["arena/let-the-games-begin", "arena/action-track", "arena/the-rush"],
    /** A duel with a rival, and with a duelist who has no songs of their own. */
    duel: ["duel/the-groove", "duel/chase", "duel/tribal", "duel/simple-action-beat", "duel/final-hour", "duel/the-9th-circle", "duel/desert-chase"],
    /** A duel with a rival when the record is tied, or can be tied by it. */
    decider: ["duel/the-last-stand"],
};
/** The songs of the duelists in the Bots Arena, by their id in shared/src/duel/duelists.ts. */
export const RIVALS: Record<string, string[]> = {
    joey: ["duel/the-groove", "duel/simple-action-beat"],
    tristan: ["duel/simple-action-beat", "duel/chase"],
    mokuba: ["duel/chase", "duel/the-groove"],
    rex: ["duel/tribal", "duel/desert-chase"],
    weevil: ["duel/tribal", "duel/chase"],
    duke: ["duel/the-groove", "duel/final-hour"],
    keith: ["duel/simple-action-beat", "duel/final-hour"],
    mai: ["duel/final-hour", "duel/the-groove"],
    bakura: ["duel/the-9th-circle", "duel/tribal"],
    yami_bakura: ["duel/the-9th-circle", "duel/chase"],
    yami_marik: ["duel/the-9th-circle", "duel/desert-chase"],
    marik: ["duel/desert-chase", "duel/the-9th-circle"],
    ishizu: ["duel/desert-chase", "duel/tribal"],
    kaiba: ["duel/final-hour", "duel/chase"],
    yami_yugi: ["duel/desert-chase", "duel/final-hour"],
};
export function songsOf(place: Place): string[] {
    if (place.startsWith("vs:")) return RIVALS[place.slice(3)] ?? PLACES.duel;
    return PLACES[place as keyof typeof PLACES];
}

/** What the duel on screen has told: whose music it is (null: not known yet). */
let cue: Place | null = null;
const listeners = new Set<() => void>();
export function onCue(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
}
/**
 * The duel is against this duelist of the Bots Arena, or anyone else (undefined), and may be a
 * `decider` (see `isDecider`); null once it's left.
 */
export function cueDuel(against: string | undefined | null, decider = false) {
    const next: Place | null = against === null ? null : decider ? "decider" : against && RIVALS[against] ? `vs:${against}` : "duel";
    if (next === cue) return;
    cue = next;
    listeners.forEach((l) => l());
}
/** The place in the duel on screen, or null while who it's against isn't known (better a moment's quiet than the wrong song). */
export const cued = () => cue;
/** The record with a rival hangs on this duel: it's tied, or this one can tie it. (Never the first, with no record yet.) */
export const isDecider = (wins: number, losses: number) => wins + losses > 0 && Math.abs(wins - losses) <= 1;
/** The place a page is. */
export const placeOf = (path: string): "menu" | "arena" | "duel" => (/^\/duel(\/|$)/.test(path) ? "duel" : /^\/bots-arena(\/|$)/.test(path) ? "arena" : "menu");

/** Under the sounds, which are the ones that tell you something. */
const VOLUME = 0.17;
/** How much of it is left under a big sound (a blow, a summon, a rare card turning up), so the two don't pile up. */
const UNDER = 0.5;
/** How long the music takes to fade away, in seconds. */
const FADE = 0.45;

/** Which of its songs each place is at. */
const turns = new Map<Place, number>();
function songOf(place: Place): string {
    const songs = songsOf(place);
    if (!turns.has(place)) turns.set(place, Math.floor(Math.random() * songs.length));
    return songs[turns.get(place)!]!;
}
/** How far into each song we are. (By song: going to a place that plays the one that's on carries it on.) */
const heard = new Map<string, number>();

/**
 * One player, kept for good and streamed from (a song decoded whole would take up to 100 MB). A phone
 * lets a player go on to another song by itself only once a touch has started it.
 */
let player: { ctx: AudioContext; el: HTMLAudioElement; bus: GainNode; dip: GainNode } | null = null;
let playing: Place | null = null;
let asked: { place: Place; answer: Promise<boolean> } | null = null;
let resting: ReturnType<typeof setTimeout> | undefined;

function getPlayer() {
    if (player) return player;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    // "playback": a larger buffer, so a busy page doesn't make it crackle.
    const ctx = new Ctx({ latencyHint: "playback" }), el = new Audio(), bus = ctx.createGain(), dip = ctx.createGain();
    // (Through the audio graph, since an iPhone ignores a player's own volume.)
    ctx.createMediaElementSource(el).connect(bus).connect(dip).connect(ctx.destination);
    bus.gain.value = 0;
    el.addEventListener("ended", () => {
        if (!playing) return;
        heard.delete(songOf(playing));
        turns.set(playing, (turns.get(playing)! + 1) % songsOf(playing).length);
        put(el, playing);
        el.play().catch(() => (playing = null));
    });
    return (player = { ctx, el, bus, dip });
}

/** Puts the place's song on, where it was left. */
function put(el: HTMLAudioElement, place: Place) {
    const song = songOf(place), at = heard.get(song);
    el.src = asset(`/sounds/${song}.mp3`);
    if (at) el.currentTime = at;
}

/**
 * Plays `place`'s music from now on, fading out what was playing. Call it from a touch or a key press
 * the first time (browsers allow no sound before one); says whether it is now playing.
 */
export function playMusic(place: Place): Promise<boolean> {
    if (asked?.place === place) return asked.answer;
    const mine: { place: Place; answer: Promise<boolean> } = { place, answer: Promise.resolve(false) };
    asked = mine;
    mine.answer = begin(place, () => asked === mine).then((ok) => {
        // One that couldn't start is tried afresh next time.
        if (!ok && asked === mine) asked = null;
        return ok;
    });
    return mine.answer;
}

async function begin(place: Place, wanted: () => boolean): Promise<boolean> {
    try {
        const p = getPlayer();
        if (!p) return false;
        clearTimeout(resting);
        if (!p.el.paused) {
            leave();
            await new Promise((r) => setTimeout(r, FADE * 1000));
            if (!wanted()) return false;
        }
        put(p.el, place);
        // (Both asked for before waiting on either: a phone only listens during the touch itself.)
        const awake = p.ctx.resume();
        await p.el.play();
        await awake;
        if (!wanted()) return false;
        playing = place;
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
    heard.set(songOf(playing), player.el.currentTime);
    playing = null;
    const { ctx, bus } = player, now = ctx.currentTime, level = bus.gain.value;
    bus.gain.cancelScheduledValues(now);
    bus.gain.setValueAtTime(level, now);
    bus.gain.linearRampToValueAtTime(0, now + FADE);
}

/** Hushes the music while something else is heard, then brings it back. */
export function duckMusic(on: boolean) {
    if (!player || !playing) return;
    const { ctx, bus } = player, now = ctx.currentTime, level = bus.gain.value;
    bus.gain.cancelScheduledValues(now);
    bus.gain.setValueAtTime(level, now);
    bus.gain.linearRampToValueAtTime(on ? 0 : VOLUME, now + FADE);
}

/** When the last of the big sounds is over, on the player's clock. */
let under = 0;
/** A big sound starts, and lasts about this long: the music dips beneath it and comes back gently after. */
export function musicUnder(seconds: number) {
    if (!player || !playing) return;
    const { ctx, dip } = player, now = ctx.currentTime;
    under = Math.max(under, now + seconds);
    dip.gain.cancelScheduledValues(now);
    dip.gain.setTargetAtTime(UNDER, now, 0.04);
    dip.gain.setTargetAtTime(1, under, 0.35);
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
