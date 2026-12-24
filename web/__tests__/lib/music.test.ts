import { existsSync } from "node:fs";
import path from "node:path";
import { DUELISTS } from "@ygo/shared";
import { cueDuel, cued, isDecider, placeOf, RIVALS, songsOf, type Place } from "@/lib/music";
import { musicPlays, onSoundChange, setMusicOn, setSoundOn } from "@/components/packs/stage/fx";

const file = (name: string) => path.join(__dirname, "../../public/sounds", name);

const duelists = DUELISTS.map((d) => d.id);
const places: Place[] = ["menu", "arena", "duel", "decider", ...duelists.map((id) => `vs:${id}` as const)];
it("has every song it plays, and none of a boss's", () => {
    for (const song of places.flatMap(songsOf)) {
        expect(existsSync(file(`${song}.mp3`))).toBe(true);
        expect(song).not.toMatch(/^bossfight/);
    }
});
it("only gives songs to duelists there are", () => {
    expect(duelists).toEqual(expect.arrayContaining(Object.keys(RIVALS)));
});

describe("in a duel", () => {
    afterEach(() => cueDuel(null));
    it("waits to know who it's against, then plays a duelist's own songs, or a duel's against anyone else", () => {
        expect(cued()).toBeNull();
        cueDuel("joey");
        expect(cued()).toBe("vs:joey");
        cueDuel(undefined);
        expect(cued()).toBe("duel");
        cueDuel(undefined, true);
        expect(cued()).toBe("decider");
    });
    it("is a decider when the record is tied or can be tied, but not at the first duel", () => {
        expect([[1, 0], [0, 1], [1, 1], [3, 2], [4, 4]].map(([w, l]) => isDecider(w!, l!))).toEqual([true, true, true, true, true]);
        expect([[0, 0], [2, 0], [1, 3]].map(([w, l]) => isDecider(w!, l!))).toEqual([false, false, false]);
    });
    it("keeps the decider's song for deciders", () => {
        expect(places.filter((p) => p !== "decider").flatMap(songsOf)).not.toEqual(expect.arrayContaining(songsOf("decider")));
    });
});

it("has a sound for a card turning each way", () => {
    expect(["turn-up.wav", "turn-down.wav"].map(file).every((f) => existsSync(f))).toBe(true);
});

it("gives the Bots Arena and a duel tracks of their own", () => {
    expect(["/bots-arena/", "/bots-arena", "/duel/", "/duel"].map(placeOf)).toEqual(["arena", "arena", "duel", "duel"]);
    expect(["/", "/menu/", "/timeline/", "/deck-builder/"].map(placeOf)).toEqual(["menu", "menu", "menu", "menu"]);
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
