import { RIVAL_IDS } from "@ygo/shared";
import { SPEAKERS, afterGame, beforeMatch } from "@/lib/rival-lines";

const played = (s: string) => [...s].map((c) => ({ winner: c === "W" ? ("player" as const) : ("opponent" as const) }));

describe("a bot rival's words", () => {
    it("every rival speaks before every match and after every game", () => {
        expect([...SPEAKERS].sort()).toEqual([...RIVAL_IDS].sort());
        for (const id of RIVAL_IDS) {
            for (const h of ["", "W", "L", "WW", "LLL", "WWWW", "LWLLLLL"]) expect(beforeMatch(id, played(h))).toMatch(/^[^{}]+$/);
            for (const over of [true, false]) for (const winner of ["me", "opp"] as const) expect(afterGame(id, { over, winner, seed: 3 })).toBeTruthy();
        }
    });

    it("looks back on the last match, and counts a streak from three", () => {
        expect(beforeMatch("kaiba", played("WWWW"))).toContain("4");
        expect(beforeMatch("joey", played("WLLLL"))).toContain("4");
        expect(beforeMatch("joey", played("LL"))).not.toContain("2");
        expect(beforeMatch("pegasus", played("L"))).not.toBe(beforeMatch("pegasus", played("W")));
    });

    it("never says the same thing before two matches running", () => {
        for (const id of RIVAL_IDS) for (const c of ["W", "L"]) for (let n = 1; n < 8; n++) expect(beforeMatch(id, played(c.repeat(n)))).not.toBe(beforeMatch(id, played(c.repeat(n + 1))));
    });

    it("says nothing on a draw, and only the rivals speak", () => {
        expect(afterGame("joey", { over: true, winner: null, seed: 0 })).toBeNull();
        expect(beforeMatch("tea", [])).toBeNull();
    });
});
