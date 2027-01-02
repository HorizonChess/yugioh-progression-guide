import { RIVAL_IDS } from "@ygo/shared";
import { SPEAKERS, afterGame, beforeMatch, howItEnded, markHeard, recallMatch, rememberMatch, voiceOf } from "@/lib/rival-lines";

const played = (s: string) => [...s].map((c) => ({ winner: c === "W" ? ("player" as const) : ("opponent" as const) }));
const game = { over: false, id: "d1" };
beforeEach(() => localStorage.clear());

describe("a bot rival's words", () => {
    it("every rival speaks before every match and after every game", () => {
        expect([...SPEAKERS].sort()).toEqual([...RIVAL_IDS].sort());
        for (const id of RIVAL_IDS) {
            for (const h of ["", "W", "L", "WW", "LLL", "WWWW", "LWLLLLL", "LLLW", "WWWL"]) for (const last of ["close", "easy", null] as const) expect(beforeMatch(id, played(h), { last })).toMatch(/^[^{}]+$/);
            for (const over of [true, false]) for (const winner of ["me", "opp"] as const) for (const how of ["close", "easy", "quit", "deckout", "trick", null] as const) for (const decider of [true, false]) expect(afterGame(id, { over, winner, id: "x", how, decider })).toBeTruthy();
        }
    });

    it("no line is said by two rivals, or listed twice, and all fit their tablet", () => {
        const all = RIVAL_IDS.flatMap((id) => { const { sets, ...moments } = voiceOf(id)!; return [...Object.values(moments).flat(), ...Object.values(sets)]; });
        expect(new Set(all).size).toBe(all.length);
        for (const line of all) expect(line.length).toBeLessThanOrEqual(100);
    });

    it("counts a streak from three, and says when one is broken", () => {
        expect(beforeMatch("joey", played("WLLLLL"))).toContain("5");
        expect(beforeMatch("joey", played("LL"))).not.toContain("2");
        expect(voiceOf("kaiba")!.brokeTheirs).toContain(beforeMatch("kaiba", played("LLLW")));
        expect(voiceOf("kaiba")!.brokeYours).toContain(beforeMatch("kaiba", played("WWWL")));
    });

    it("has a word on a set that means something to them, and looks back on how close the last match was", () => {
        expect(beforeMatch("pegasus", played("W"), { set: "Spell Ruler" })).toContain("Toon World");
        expect(voiceOf("joey")!.afterCloseLoss).toContain(beforeMatch("joey", played("W"), { set: "Flaming Eternity", last: "close" }));
    });

    it("knows how a game ended", () => {
        const end = (winnerLp: number, turn: number, reason = "LP reached 0") => howItEnded({ winnerLp, turn, reason });
        expect([end(300, 12), end(8000, 9), end(4000, 4), end(4000, 12)]).toEqual(["close", "easy", "easy", null]);
        expect([end(8000, 2, "Yugi surrendered"), end(3000, 30, "Cards can't be drawn"), end(8000, 9, 'Victory by the effect of "Final Countdown"')]).toEqual(["quit", "deckout", "trick"]);
        expect(voiceOf("kaiba")!.deciderLoss).toContain(afterGame("kaiba", { over: true, winner: "me", id: "a", how: "close", decider: true }));
    });

    it("doesn't say a line again while there are others", () => {
        for (const id of RIVAL_IDS) {
            const said = Array.from({ length: 4 }, () => { const line = afterGame(id, { ...game, winner: "opp" })!; markHeard(line); return line; });
            expect(new Set(said).size).toBe(4);
        }
    });

    it("remembers how a run's last match went, and only that one", () => {
        rememberMatch({ run: "r1", set: "Metal Raiders", won: true, how: "close" });
        expect(recallMatch("r1", { winner: "player", packName: "Metal Raiders" })).toBe("close");
        expect(recallMatch("r1", { winner: "opponent", packName: "Metal Raiders" })).toBeNull();
        expect(recallMatch("r2", { winner: "player", packName: "Metal Raiders" })).toBeNull();
    });

    it("says nothing on a draw, and only the rivals speak", () => {
        expect(afterGame("joey", { over: true, winner: null, id: "" })).toBeNull();
        expect(beforeMatch("tea", [])).toBeNull();
    });
});
