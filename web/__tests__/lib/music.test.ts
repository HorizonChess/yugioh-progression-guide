import { existsSync } from "node:fs";
import path from "node:path";
import { DUELISTS } from "@ygo/shared";
import { fieldKind, type FieldKind } from "@/lib/field-scenes";
import { cued, cueField, cueRival, FIELDS, placeOf, RIVALS, songsOf, type Place } from "@/lib/music";
import { musicPlays, onSoundChange, setMusicOn, setSoundOn } from "@/components/packs/stage/fx";

const file = (name: string) => path.join(__dirname, "../../public/sounds", name);

const duelists = DUELISTS.map((d) => d.id);
const places: Place[] = ["menu", "arena", "duel", ...duelists.map((id) => `vs:${id}` as const), ...(Object.keys(FIELDS) as FieldKind[]).map((k) => `field:${k}` as const)];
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
    afterEach(() => {
        cueField(null);
        cueRival(null);
    });
    it("waits to know who it's against, then plays their songs, or a Field Spell's while one is in play", () => {
        expect(cued()).toBeNull();
        cueRival("joey");
        expect(cued()).toBe("vs:joey");
        cueField(fieldKind(59197169)); // Yami
        expect(cued()).toBe("field:dark");
        cueField(null);
        expect(cued()).toBe("vs:joey");
    });
    it("plays the duel's own against anyone else, and through a scene with no songs", () => {
        cueRival(undefined);
        expect(cued()).toBe("duel");
        cueField(fieldKind(123));
        expect(cued()).toBe("duel");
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
