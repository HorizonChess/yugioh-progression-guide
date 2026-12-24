import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { FILES, LEAD, LOOPS, moodFor, type Mood } from "@/lib/music";
import { musicPlays, onSoundChange, setMusicOn, setSoundOn } from "@/components/packs/stage/fx";

const file = (name: string) => path.join(__dirname, "../../public/sounds", name);

it.each(Object.keys(LOOPS) as Mood[])("the %s track is there, and as long as its loop needs", (mood) => {
    // (128 kbit/s: 16,000 bytes a second.)
    expect(statSync(file(FILES[mood])).size / 16000).toBeGreaterThanOrEqual(LOOPS[mood] + LEAD * 2);
});
it("has a sound for a card turning each way", () => {
    expect(["turn-up.wav", "turn-down.wav"].map(file).every((f) => existsSync(f))).toBe(true);
});

it("gives the Bots Arena and a duel tracks of their own", () => {
    expect(["/bots-arena/", "/bots-arena", "/duel/", "/duel"].map(moodFor)).toEqual(["arena", "arena", "duel", "duel"]);
    expect(["/", "/menu/", "/timeline/", "/deck-builder/"].map(moodFor)).toEqual(["menu", "menu", "menu", "menu"]);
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
