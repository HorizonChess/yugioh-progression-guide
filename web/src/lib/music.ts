"use client";

/*
 * The background music, composed as it plays (no audio files, like every other sound here). It
 * never loops, so there is no seam to notice, and it's kept well under the sounds. Three tracks,
 * each with a scale, a pace and instruments of its own:
 *   calm: most of the app. Hijaz on D, the "Egyptian" colour the game's look asks for: long chords
 *         and a few harp notes.
 *   arena: the Bots Arena. A minor, a slow march: horns calling over drums, before the fight.
 *   duel: a duel. C harmonic minor, the quickest: a restless low pulse and a nervous line over it.
 *
 * `composeBar` decides the notes and knows nothing of audio; `playMusic` schedules them a little
 * ahead of time. Whether it plays at all is up to components/layout/BackgroundMusic.tsx.
 */

export type Mood = "calm" | "arena" | "duel";
export interface Tone {
    kind: "pad" | "pluck" | "horn" | "bass" | "drum" | "tick";
    /** Seconds from the start of the bar. */
    at: number;
    dur: number;
    /** Pitch, as a MIDI note (60 is middle C). */
    midi: number;
    vol: number;
}

interface Track {
    /** Seconds per beat. */
    beat: number;
    /** The notes it may use, as pitch classes (0 is C). */
    scale: number[];
    /** One chord a bar, root first. Nothing low enough to distort on a phone's speaker. */
    chords: number[][];
    pad: number;
    /** The plucked line: the chance of a note on each half beat, and how long it rings. */
    line?: { chance: number; dur: number };
    /** The beats the drum and the tick fall on. */
    drums: number[];
    ticks: number[];
    /** The lowpass over it all: lower is darker. */
    tone: number;
}
const D = [50, 57, 62, 66], GM = [50, 55, 62, 70], EB = [51, 58, 63, 67], CM = [48, 55, 63, 67];
const AM = [45, 57, 60, 64], F = [53, 57, 60, 65], G = [55, 59, 62, 67], DM = [50, 57, 62, 65], EM = [52, 59, 64, 67];
const AB = [56, 60, 63, 68], FM = [53, 56, 60, 65];
export const TRACKS: Record<Mood, Track> = {
    calm: { beat: 1, scale: [2, 3, 6, 7, 9, 10, 0], chords: [D, GM, EB, D, CM, GM, EB, D], pad: 0.05, line: { chance: 0.3, dur: 2.6 }, drums: [], ticks: [], tone: 1900 },
    arena: { beat: 0.66, scale: [9, 11, 0, 2, 4, 5, 7], chords: [AM, AM, F, G, AM, DM, EM, AM], pad: 0.035, drums: [0, 2, 4, 6, 6.5, 7], ticks: [1, 3, 5], tone: 1700 },
    duel: { beat: 0.46, scale: [0, 2, 3, 5, 7, 8, 11], chords: [CM, CM, AB, G, CM, FM, G, CM], pad: 0.03, line: { chance: 0.34, dur: 1 }, drums: [0, 3, 4, 7], ticks: [1, 2.5, 5, 6, 6.5], tone: 1500 },
};
export const BEATS = 8;
/** How long one bar lasts, in seconds. */
export const barLength = (mood: Mood) => TRACKS[mood].beat * BEATS;

/** The track for a page. */
export const moodFor = (path: string): Mood => (/^\/duel(\/|$)/.test(path) ? "duel" : /^\/bots-arena(\/|$)/.test(path) ? "arena" : "calm");

/** The horns' calls: which note of the chord, on which beat, for how many. Each is answered by a bar of rest. */
const CALLS = [
    [[1, 0, 1.5], [1, 1.5, 0.5], [2, 2, 2], [3, 4, 4]],
    [[3, 0, 1.5], [2, 1.5, 0.5], [3, 2, 2], [2, 4, 4]],
    [[1, 0, 1], [2, 1, 1], [3, 2, 5]],
] as const;

/** The notes of the `n`th bar. The same `random` gives the same bar. */
export function composeBar(mood: Mood, n: number, random: () => number = Math.random): Tone[] {
    const track = TRACKS[mood], { beat } = track, length = barLength(mood);
    const chord = track.chords[n % track.chords.length]!;
    // The chord swells in and outlasts its bar a little, so one melts into the next.
    const tones: Tone[] = chord.map((midi) => ({ kind: "pad", at: 0, dur: length * 1.3, midi, vol: track.pad }));
    // The line: it starts on a note of the chord and wanders by steps, resting often and for every fourth bar.
    if (track.line && n % 4 !== 3) {
        // (From A3 to D5.)
        const line = Array.from({ length: 18 }, (_, i) => 57 + i).filter((m) => track.scale.includes(m % 12));
        const home = line.map((_, i) => i).filter((i) => chord.some((c) => c % 12 === line[i]! % 12));
        let at = home[Math.floor(random() * home.length)]!;
        for (let half = 0; half < BEATS * 2; half++) {
            if (half > 0 && random() > track.line.chance) continue;
            tones.push({ kind: "pluck", at: half * 0.5 * beat, dur: track.line.dur, midi: line[at]!, vol: 0.07 + random() * 0.04 });
            const step = (random() < 0.5 ? -1 : 1) * (random() < 0.8 ? 1 : 2);
            at = Math.min(line.length - 1, Math.max(0, at + step));
        }
    }
    if (mood === "arena" && n % 2 === 0) {
        for (const [note, at, beats] of CALLS[Math.floor(random() * CALLS.length)]!) tones.push({ kind: "horn", at: at * beat, dur: beats * beat * 1.05, midi: chord[note]!, vol: 0.045 });
    }
    if (mood === "duel") {
        // The pulse: the chord's root on every half beat, leaning on the third and leaping an octave at the bar's end.
        for (let half = 0; half < BEATS * 2; half++) tones.push({ kind: "bass", at: half * 0.5 * beat, dur: 0.2, midi: chord[0]! + (half >= 14 ? 12 : 0), vol: half % 3 === 0 ? 0.13 : 0.07 });
    }
    for (const b of track.drums) tones.push({ kind: "drum", at: b * beat, dur: 0.4, midi: 45, vol: b === 0 ? 0.2 : 0.12 });
    for (const b of track.ticks) tones.push({ kind: "tick", at: b * beat, dur: 0.05, midi: 80, vol: 0.03 + random() * 0.015 });
    return tones;
}

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
let stopPlaying: (() => void) | null = null;
let sleeping: ReturnType<typeof setTimeout> | undefined;

/** One note, let go of when it ends. */
function sound(c: AudioContext, t: number, tone: Tone, to: AudioNode) {
    const g = c.createGain(), freq = 440 * 2 ** ((tone.midi - 69) / 12), end = t + tone.dur;
    const sources: AudioScheduledSourceNode[] = [], nodes: AudioNode[] = [g];
    const osc = (type: OscillatorType, f: number, detune = 0) => {
        const o = c.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(f, t);
        o.detune.value = detune;
        o.connect(g);
        sources.push(o);
        return o;
    };
    g.gain.setValueAtTime(0.0001, t);
    if (tone.kind === "pad") {
        osc("triangle", freq, -5);
        osc("triangle", freq, 6);
        g.gain.linearRampToValueAtTime(tone.vol, t + tone.dur * 0.35);
        g.gain.linearRampToValueAtTime(0.0001, end);
    } else if (tone.kind === "horn") {
        osc("sawtooth", freq, -4);
        osc("sawtooth", freq, 5);
        g.gain.linearRampToValueAtTime(tone.vol, t + 0.09);
        g.gain.setValueAtTime(tone.vol, t + tone.dur * 0.6);
        g.gain.linearRampToValueAtTime(0.0001, end);
    } else {
        g.gain.exponentialRampToValueAtTime(tone.vol, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, end);
        if (tone.kind === "pluck" || tone.kind === "bass") {
            osc("triangle", freq);
        } else if (tone.kind === "drum") {
            osc("sine", freq * 1.5).frequency.exponentialRampToValueAtTime(freq, t + 0.12);
        } else {
            const s = c.createBufferSource(), f = c.createBiquadFilter();
            s.buffer = noise;
            f.type = "bandpass";
            f.frequency.value = 2400;
            s.connect(f).connect(g);
            sources.push(s);
            nodes.push(f);
        }
    }
    g.connect(to);
    for (const s of sources) {
        s.start(t);
        s.stop(end + 0.05);
    }
    sources[0]!.onended = () => [...sources, ...nodes].forEach((n) => n.disconnect());
}

/**
 * Plays `mood` from now on, crossfading from what was playing. Call it from a touch or a key press
 * the first time (browsers allow no sound before one, and may leave this waiting until there is one);
 * says whether this call is the one now playing.
 */
export async function playMusic(mood: Mood): Promise<boolean> {
    stopMusic();
    const mine = (stopPlaying = () => undefined);
    try {
        clearTimeout(sleeping);
        if (!ctx) {
            const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
            if (!Ctx) return false;
            // "playback": a larger buffer, so a busy page doesn't make it crackle.
            ctx = new Ctx({ latencyHint: "playback" });
            noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.1), ctx.sampleRate);
            const d = noise.getChannelData(0);
            for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        }
        if (ctx.state !== "running") await ctx.resume();
    } catch {
        return false;
    }
    // (Stopped, or asked for another mood, while the audio was waking.)
    if (stopPlaying !== mine) return false;
    const c = ctx, now = c.currentTime;
    const bus = c.createGain(), soft = c.createBiquadFilter(), echo = c.createDelay(1), back = c.createGain();
    bus.gain.setValueAtTime(0, now);
    bus.gain.linearRampToValueAtTime(0.4, now + 3);
    soft.type = "lowpass";
    soft.frequency.value = TRACKS[mood].tone;
    echo.delayTime.value = 0.45;
    back.gain.value = 0.35;
    soft.connect(bus).connect(c.destination);
    soft.connect(echo).connect(back).connect(echo);
    back.connect(bus);

    let bar = 0, next = now + 0.1;
    const schedule = () => {
        while (next < c.currentTime + 2) {
            for (const tone of composeBar(mood, bar)) sound(c, next + tone.at, tone, soft);
            next += barLength(mood);
            bar++;
        }
    };
    schedule();
    const timer = setInterval(schedule, 500);
    stopPlaying = () => {
        clearInterval(timer);
        const t = c.currentTime;
        bus.gain.cancelScheduledValues(t);
        bus.gain.setTargetAtTime(0, t, 0.35);
        setTimeout(() => [bus, soft, echo, back].forEach((n) => n.disconnect()), 2500);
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
