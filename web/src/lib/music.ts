"use client";

/*
 * The background music, composed as it plays (no audio files, like every other sound here): slow
 * chords and a sparse plucked line in the Hijaz scale on D, the "Egyptian" colour the game's look
 * asks for. It never loops, so there is no seam to notice, and it's kept well under the sounds.
 *   calm: everywhere but the duel. Long chords, a few harp notes, silence every fourth bar.
 *   duel: quicker and darker, over a soft hand drum.
 *
 * `composeBar` decides the notes and knows nothing of audio; `playMusic` schedules them a little
 * ahead of time. Whether it plays at all is up to components/layout/BackgroundMusic.tsx.
 */

export type Mood = "calm" | "duel";
export interface Tone {
    kind: "pad" | "pluck" | "drum" | "tick";
    /** Seconds from the start of the bar. */
    at: number;
    dur: number;
    /** Pitch, as a MIDI note (60 is middle C). */
    midi: number;
    vol: number;
}

/** Hijaz on D: D, E flat, F sharp, G, A, B flat, C. */
export const SCALE = [2, 3, 6, 7, 9, 10, 0];
/** The chords, all in the scale: D, G minor, E flat, C minor. Nothing low enough to distort on a phone's speaker. */
const D = [50, 57, 62, 66], GM = [50, 55, 62, 70], EB = [51, 58, 63, 67], CM = [48, 55, 63, 67];
const CHORDS: Record<Mood, number[][]> = { calm: [D, GM, EB, D, CM, GM, EB, D], duel: [D, D, EB, D, CM, CM, EB, D] };
const BEAT: Record<Mood, number> = { calm: 1, duel: 0.62 };
export const BEATS = 8;
/** How long one bar lasts, in seconds. */
export const barLength = (mood: Mood) => BEAT[mood] * BEATS;

/** The scale's notes the plucked line walks on, from A3 to D5. */
const LINE = Array.from({ length: 18 }, (_, i) => 57 + i).filter((m) => SCALE.includes(m % 12));

/** The notes of the `n`th bar. The same `random` gives the same bar. */
export function composeBar(mood: Mood, n: number, random: () => number = Math.random): Tone[] {
    const beat = BEAT[mood], length = barLength(mood);
    const chord = CHORDS[mood][n % CHORDS[mood].length]!;
    // The chord swells in and outlasts its bar a little, so one melts into the next.
    const tones: Tone[] = chord.map((midi) => ({ kind: "pad", at: 0, dur: length * 1.3, midi, vol: mood === "calm" ? 0.05 : 0.045 }));
    // The line: it starts on a note of the chord and wanders by steps, resting often and for every fourth bar.
    if (n % 4 !== 3) {
        const home = LINE.map((_, i) => i).filter((i) => chord.some((c) => c % 12 === LINE[i]! % 12));
        let at = home[Math.floor(random() * home.length)]!;
        for (let half = 0; half < BEATS * 2; half++) {
            if (half > 0 && random() > (mood === "calm" ? 0.3 : 0.36)) continue;
            tones.push({ kind: "pluck", at: half * 0.5 * beat, dur: mood === "calm" ? 2.6 : 1.4, midi: LINE[at]!, vol: 0.07 + random() * 0.04 });
            const step = (random() < 0.5 ? -1 : 1) * (random() < 0.8 ? 1 : 2);
            at = Math.min(LINE.length - 1, Math.max(0, at + step));
        }
    }
    if (mood === "duel") {
        for (const b of [0, 3, 4]) tones.push({ kind: "drum", at: b * beat, dur: 0.4, midi: 45, vol: b === 0 ? 0.2 : 0.13 });
        for (const b of [1, 2.5, 6, 7]) tones.push({ kind: "tick", at: b * beat, dur: 0.05, midi: 80, vol: 0.03 + random() * 0.015 });
    }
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
    } else {
        g.gain.exponentialRampToValueAtTime(tone.vol, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, end);
        if (tone.kind === "pluck") {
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
    soft.frequency.value = mood === "calm" ? 1900 : 1500;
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
