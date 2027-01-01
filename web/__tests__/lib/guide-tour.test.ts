import { guide } from "@/lib/guide/store";
import { tourDid, tourOnRoad, tourStep, welcomeLines } from "@/lib/guide/welcome";

beforeEach(() => {
    jest.useFakeTimers();
    localStorage.clear();
    guide.reset();
});
afterEach(() => jest.useRealTimers());

describe("the tour", () => {
    const who = { mode: "solo" as const, stage: 0, packs: 24, duels: 0 };

    it("doesn't send a solo player to duel where they can only record", () => {
        tourOnRoad("run-1", who, true);
        guide.silence();
        tourDid("deck", "run-1", who);
        expect(guide.current()?.text).not.toMatch(/right here/);
    });

    it("moves past the duel when one was played in the game", () => {
        tourOnRoad("run-1", who, true);
        guide.silence();
        tourDid("deck", "run-1", who, { quiet: true });
        tourOnRoad("run-1", { ...who, duels: 1 }, false);
        expect(tourStep("run-1")).toBe("rewards");
        expect(guide.current()?.go?.href).toBe("/rewards");
    });

    it("moves on at once even when his line follows later", () => {
        tourOnRoad("run-1", who, true);
        guide.silence();
        tourDid("duel", "run-1", who, { wait: 1500 });
        expect(tourStep("run-1")).toBe("rewards");
        expect(guide.current()).toBeNull();
        jest.advanceTimersByTime(1600);
        expect(guide.current()?.go?.href).toBe("/rewards");
    });

    it("has a script for every player", () => {
        expect(welcomeLines("haul", {})[0]!.text).not.toMatch(/only open once/);
        expect(welcomeLines("haul", { account: "member" })[0]!.text).toMatch(/only open once/);
    });
});
