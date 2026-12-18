import arenaJson from "@/data/guide/arena.json";
import { DUELISTS } from "@ygo/shared";
import { competitiveLine, lentLine, meetLine, newlyLent, noDeckLine, practiceLines, practiceResult, type ArenaRecord } from "@/lib/guide/arena";
import { PRIORITY } from "@/lib/guide/lines";

const ROSTER = DUELISTS.map((d) => ({ id: d.id, name: d.name.split(" ")[0]!, label: d.name }));
const rec = (won: number, lost: number) => ({ won, lost, drawn: 0 });

describe("Yugi in the Bots Arena", () => {
    beforeEach(() => localStorage.clear());

    it("knows everyone on the roster, the practice bot and solo", () => {
        for (const who of [...DUELISTS.map((d) => d.id), "bot", "solo"]) expect(meetLine(who)?.text).toBeTruthy();
        expect(meetLine("nobody")).toBeNull();
        expect(meetLine("kaiba")!.text).toMatch(/Blue-Eyes/);
    });

    it("has a word for a win and a loss against each duelist and the bot", () => {
        for (const who of [...DUELISTS.map((d) => d.id), "bot"]) {
            expect(practiceLines(who, true, { [who]: rec(1, 0) }, ROSTER)[0]).toMatchObject({ mood: "happy", priority: PRIORITY.result });
            expect(practiceLines(who, false, { [who]: rec(0, 1) }, ROSTER)[0]).toMatchObject({ mood: "sad" });
        }
    });

    it("points up the roster after a second win, unless the next one is already beaten", () => {
        expect(practiceLines("rex", true, { rex: rec(1, 0) }, ROSTER)).toHaveLength(1);
        const [, nudge] = practiceLines("rex", true, { rex: rec(2, 1) }, ROSTER);
        expect(nudge!.text).toMatch(/2 wins.*Rex.*Weevil/);
        expect(nudge!.target).toBe('.op-tile[aria-label="Weevil Underwood"]');
        expect(practiceLines("rex", true, { rex: rec(2, 0), weevil: rec(1, 0) }, ROSTER)).toHaveLength(1);
        // Nobody above the Pharaoh.
        expect(practiceLines("yami_yugi", true, { yami_yugi: rec(3, 0) }, ROSTER)).toHaveLength(1);
    });

    it("points down the roster when someone keeps winning", () => {
        expect(practiceLines("joey", false, { joey: rec(0, 1) }, ROSTER)).toHaveLength(1);
        expect(practiceLines("joey", false, { joey: rec(0, 2) }, ROSTER)[1]!.text).toMatch(/Joey.*Mai/);
        // Nobody below Serenity.
        expect(practiceLines("serenity", false, { serenity: rec(0, 3) }, ROSTER)).toHaveLength(1);
    });

    it("reads the match just finished off the record, once", () => {
        const before: ArenaRecord = { joey: rec(1, 1) };
        expect(practiceResult(before)).toBeNull(); // the first look: nothing to compare with
        expect(practiceResult(before)).toBeNull();
        expect(practiceResult({ joey: rec(1, 2) })).toEqual({ who: "joey", won: false });
        expect(practiceResult({ joey: rec(1, 2) })).toBeNull();
        expect(practiceResult({ joey: rec(1, 2), kaiba: rec(1, 0) })).toEqual({ who: "kaiba", won: true });
        // Several at once (another device): nothing to react to.
        expect(practiceResult({ joey: rec(2, 3), kaiba: rec(1, 0) })).toBeNull();
    });

    it("leads to the deck builder when there's no deck", () => {
        expect(noDeckLine().go?.href).toBe("/deck-builder");
    });

    it("says a deck was won, once, and not for those won before this browser knew", () => {
        localStorage.removeItem("ygo-arena-decks-seen");
        expect(newlyLent(["joey:dk"])).toEqual([]);
        expect(newlyLent(["joey:dk", "mai:bc"])).toEqual(["mai:bc"]);
        expect(newlyLent(["joey:dk", "mai:bc"])).toEqual([]);
        const line = lentLine("Mai Valentine", "mai:bc");
        expect(line.text).toContain("Mai Valentine's deck");
        expect(line.key).toBe("arena:lent:mai:bc");
    });

    it("keeps every line under 140 characters, with the longest names filled in", () => {
        const all = [
            ...Object.values(arenaJson.who).flatMap((w) => [...w.meet, ...("won" in w ? w.won : []), ...("lost" in w ? w.lost : [])]),
            ...[...arenaJson.tougher, ...arenaJson.easier].map((t) => t.replace("{name}", "Serenity").replace("{next}", "Serenity").replace("{n}", "12")),
            arenaJson.noDeck,
            ...arenaJson.lent.map((t) => t.replace("{name}", "Maximillion Pegasus")),
            competitiveLine("Pegasus").text,
        ];
        for (const text of all) {
            expect(text.length).toBeLessThanOrEqual(140);
            expect(text).not.toMatch(/\{\w+\}/);
        }
    });
});
