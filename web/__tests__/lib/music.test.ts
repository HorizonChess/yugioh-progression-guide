import { barLength, composeBar, SCALE, type Mood } from "@/lib/music";
import { musicPlays, onSoundChange, setMusicOn, setSoundOn } from "@/components/packs/stage/fx";

/** A repeatable stand-in for Math.random. */
const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

describe.each<Mood>(["calm", "duel"])("the %s music", (mood) => {
    const bars = Array.from({ length: 64 }, (_, n) => composeBar(mood, n, seeded(n + 1)));

    it("stays in its scale, and starts every note within its bar", () => {
        for (const tone of bars.flat()) {
            if (tone.kind === "pad" || tone.kind === "pluck") expect(SCALE).toContain(tone.midi % 12);
            expect(tone.at).toBeGreaterThanOrEqual(0);
            expect(tone.at).toBeLessThan(barLength(mood));
        }
    });
    it("always has a chord, and rests its line every fourth bar", () => {
        bars.forEach((bar, n) => {
            expect(bar.filter((t) => t.kind === "pad")).toHaveLength(4);
            expect(bar.some((t) => t.kind === "pluck")).toBe(n % 4 !== 3);
        });
    });
    it("has the drum only in a duel", () => {
        expect(bars.flat().some((t) => t.kind === "drum")).toBe(mood === "duel");
    });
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
