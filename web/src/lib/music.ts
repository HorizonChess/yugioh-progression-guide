"use client";

import type { FieldKind } from "@/lib/field-scenes";
import { asset } from "@/lib/utils";

/*
 * The background music: recorded songs (all CC0: public/sounds/CREDITS.md). Each place has a few,
 * which play in turn from a different one each visit, and coming back to a place picks its song up
 * where it was left. In a duel, the duelist you face brings songs of their own (the Bots Arena), and
 * a Field Spell in play brings those of its scene, for as long as it's there: the duel tells what it
 * knows with `cueRival` and `cueField`. Whether any music plays at all is up to
 * components/layout/BackgroundMusic.tsx. (public/sounds/bossfight and shop wait for their features.)
 */


export type Place = "menu" | "arena" | "duel" | `vs:${string}` | `field:${FieldKind}`;

const PLACES = {
    menu: ["menu/eastern-synth", "menu/funked-up", "menu/eastern-arctic-dubstep", "menu/midnight-cruiser"],
    arena: ["arena/let-the-games-begin", "arena/action-track", "arena/the-rush"],
    /** A duel with a rival, and with a duelist who has no songs of their own. */
    duel: ["duel/the-groove", "duel/chase", "duel/tribal", "duel/simple-action-beat", "duel/final-hour", "duel/the-9th-circle", "duel/desert-chase"],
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
/** The songs of the scenes Field Spells set. (One with none yet leaves the music as it was.) */
export const FIELDS: Partial<Record<FieldKind, string[]>> = {
    dark: ["duel/the-9th-circle"],
    forest: ["duel/tribal"],
    desert: ["duel/desert-chase"],
    city: ["menu/midnight-cruiser"],
    tomb: ["menu/eastern-synth"],
};
export function songsOf(place: Place): string[] {
    if (place.startsWith("vs:")) return RIVALS[place.slice(3)] ?? PLACES.duel;
    if (place.startsWith("field:")) return FIELDS[place.slice(6) as FieldKind] ?? PLACES.duel;
    return PLACES[place as keyof typeof PLACES];
}

/** What the duel on screen has told: who it's against (null: not known yet), and the scene set. */
let rival: Place | null = null, field: Place | null = null;
const listeners = new Set<() => void>();
export function onCue(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
}
const told = () => listeners.forEach((l) => l());
/** The duel is against this duelist of the Bots Arena, or anyone else (undefined); null once it's left. */
export function cueRival(id: string | undefined | null) {
    const next: Place | null = id === null ? null : id && RIVALS[id] ? `vs:${id}` : "duel";
    if (next === rival) return;
    rival = next;
    told();
}
/** A Field Spell sets this scene; null when none does. */
export function cueField(kind: FieldKind | null) {
    const next: Place | null = kind && FIELDS[kind] ? `field:${kind}` : null;
    if (next === field) return;
    field = next;
    told();
}
/** The place in the duel on screen, or null while who it's against isn't known (better a moment's quiet than the wrong song). */
export const cued = () => (rival ? (field ?? rival) : null);
/** The place a page is. */
export const placeOf = (path: string): "menu" | "arena" | "duel" => (/^\/duel(\/|$)/.test(path) ? "duel" : /^\/bots-arena(\/|$)/.test(path) ? "arena" : "menu");

/** Under the sounds, which are the ones that tell you something. */
const VOLUME = 0.22;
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
let player: { ctx: AudioContext; el: HTMLAudioElement; bus: GainNode } | null = null;
let playing: Place | null = null;
let asked: { place: Place; answer: Promise<boolean> } | null = null;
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
        heard.delete(songOf(playing));
        turns.set(playing, (turns.get(playing)! + 1) % songsOf(playing).length);
        put(el, playing);
        el.play().catch(() => (playing = null));
    });
    return (player = { ctx, el, bus });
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
