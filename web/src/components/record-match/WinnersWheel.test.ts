import { wheelPrizesFor } from "@ygo/shared";
import { wedgeTones } from "./WinnersWheel";

describe("the wheel's colours", () => {
    it.each(["solo", "duo"] as const)("no two neighbours share one, all the way around (%s)", (mode) => {
        const tones = wedgeTones(wheelPrizesFor(mode));
        tones.forEach((tone, i) => expect(tone).not.toBe(tones[(i + 1) % tones.length]));
    });

    it("needs a third colour only for an odd number of wedges", () => {
        expect(wedgeTones(wheelPrizesFor("solo"))).not.toContain("odd");
        expect(wedgeTones(wheelPrizesFor("duo")).filter((t) => t === "odd")).toHaveLength(1);
    });

    it("closes the circle for an odd wheel without Snatch Steal too", () => {
        expect(wedgeTones([{ id: "a" }, { id: "b" }, { id: "c" }])).toEqual(["light", "dark", "odd"]);
    });
});
