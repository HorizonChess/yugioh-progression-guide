import { RIVAL_IDS } from "@ygo/shared";
import shadowJson from "@/data/guide/shadow.json";
import { shadowPickLine, shadowRoadLine } from "@/lib/guide/shadow";

describe("Yugi's hunches about a shadow match's rival", () => {
    it("has one for every rival as they're picked, and two along the run", () => {
        for (const who of RIVAL_IDS) {
            expect(shadowPickLine(who)?.text).toBeTruthy();
            expect(shadowRoadLine(who, 0, "run")).toBeNull();
            expect(shadowRoadLine(who, 1, "run")).toBeNull();
            const [early, late] = [shadowRoadLine(who, 2, "run")!, shadowRoadLine(who, 5, "run")!];
            expect(shadowRoadLine(who, 4, "run")!.text).toBe(early.text);
            expect(late.text).not.toBe(early.text);
            expect(late.once).not.toBe(early.once);
        }
        expect(shadowPickLine("mai")).toBeNull();
    });

    it("never says what it is: he doesn't know", () => {
        const all = [...Object.values(shadowJson.pick), ...Object.values(shadowJson.road).flat()];
        expect(all).toHaveLength(12);
        for (const text of all) {
            expect(text.length).toBeLessThanOrEqual(140);
            expect(text).not.toMatch(/cheat|secret|power|millennium|sees? (your|my)|buys?\b|stack|extra card/i);
        }
    });
});
