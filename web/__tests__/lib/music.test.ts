import { barLength, composeBar, moodFor, TRACKS, type Mood } from "@/lib/music";
import { musicPlays, onSoundChange, setMusicOn, setSoundOn } from "@/components/packs/stage/fx";

/** A repeatable stand-in for Math.random. */
const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

describe.each<Mood>(["calm", "arena", "duel"])("the %s music", (mood) => {
    const bars = Array.from({ length: 64 }, (_, n) => composeBar(mood, n, seeded(n + 1)));

    it("stays in its scale, and starts every note within its bar", () => {
        for (const tone of bars.flat()) {
            if (tone.kind !== "drum" && tone.kind !== "tick") expect(TRACKS[mood].scale).toContain(tone.midi % 12);
            expect(tone.at).toBeGreaterThanOrEqual(0);
            expect(tone.at).toBeLessThan(barLength(mood));
        }
    });
    it("always has a chord, and rests its melody", () => {
        bars.forEach((bar, n) => {
            expect(bar.filter((t) => t.kind === "pad")).toHaveLength(4);
            expect(bar.some((t) => t.kind === "pluck")).toBe(mood !== "arena" && n % 4 !== 3);
            expect(bar.some((t) => t.kind === "horn")).toBe(mood === "arena" && n % 2 === 0);
        });
    });
    it("has drums everywhere but in the calm one, and the low pulse only in a duel", () => {
        expect(bars.flat().some((t) => t.kind === "drum")).toBe(mood !== "calm");
        expect(bars.flat().some((t) => t.kind === "bass")).toBe(mood === "duel");
    });
});

it("gives the Bots Arena and a duel tracks of their own", () => {
    expect(["/bots-arena/", "/bots-arena", "/duel/", "/duel"].map(moodFor)).toEqual(["arena", "arena", "duel", "duel"]);
    expect(["/", "/menu/", "/timeline/", "/deck-builder/"].map(moodFor)).toEqual(["calm", "calm", "calm", "calm"]);
});

describe("the music's switch", () => {
    beforeEach(() => localStorage.clear());
    it("is on until switched off, goes quiet with all sound, and tells whoever listens", () => {
        const heard = jest.fn();
        const stop = onSoundChange(heard);
        expect(musicPlays()).toBe(true);
        setMusicOn(false);
        expect(musicPlays()).toBe(false);
        setMusicOn(true);
        setSoundOn(false);
        expect(musicPlays()).toBe(false);
        // Its own choice is kept for when the sound is back.
        setSoundOn(true);
        expect(musicPlays()).toBe(true);
        expect(heard).toHaveBeenCalledTimes(4);
        stop();
        setMusicOn(false);
        expect(heard).toHaveBeenCalledTimes(4);
    });
});
