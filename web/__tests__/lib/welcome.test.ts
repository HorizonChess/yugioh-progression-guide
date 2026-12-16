import welcomeJson from "@/data/guide/welcome.json";
import { guide } from "@/lib/guide/store";
import { replayWelcome, skipTour, tourDid, tourOnRoad, tourStep, welcome, welcomed, welcomeLines } from "@/lib/guide/welcome";

describe("Yugi's welcome", () => {
    beforeEach(() => {
        localStorage.clear();
        guide.reset();
    });

    it("fills in the run: its set, its packs and the rival's own name", () => {
        const duo = welcomeLines("tour", { mode: "duo", set: "Metal Raiders", packs: 12, rival: "Bakura" });
        const text = duo.map((l) => l.text).join(" ");
        expect(text).toContain("Bakura");
        expect(text).toContain("Metal Raiders");
        expect(text).toContain("12 packs");
        expect(text).not.toMatch(/\{\w+\}|Kaiba/);
        // Solo never mentions a rival.
        const solo = welcomeLines("tour", { mode: "solo", set: "Metal Raiders", packs: 12 }).map((l) => l.text).join(" ");
        expect(solo).not.toMatch(/rival|\{\w+\}/i);
    });

    it("says hello once, wherever the player starts, and keeps the menu's welcome to the way in", () => {
        expect(welcomeLines("hello", { account: "guest" })).toHaveLength(1);
        expect(welcomeLines("menu", { account: "guest" })).toHaveLength(1);
        expect(welcomeLines("new-run", { account: "member" })).toHaveLength(1);
    });

    it("says a welcome once per device, a duo run's tour apart from a solo one's, and replays on request", () => {
        expect(welcome("tour", { mode: "solo" })).toBe(true);
        expect(guide.state().more).toBe(welcomeLines("tour", { mode: "solo" }).length - 1);
        guide.silence();
        expect(welcome("tour", { mode: "solo" })).toBe(false);
        expect(welcomed("tour", { mode: "duo" })).toBe(false);
        replayWelcome();
        expect(welcome("tour", { mode: "solo" })).toBe(true);
    });

    it("doesn't count a welcome as said while the guide is off", () => {
        localStorage.setItem("ygo-guide", "off");
        expect(welcome("collection")).toBe(false);
        localStorage.removeItem("ygo-guide");
        expect(welcome("collection")).toBe(true);
    });

    it("points every line but his hello at something, and keeps every wording under 140 characters", () => {
        const { intro, steps, finish } = welcomeJson.tour;
        const all = [...intro, ...steps, finish, ...Object.values(welcomeJson.screens).flat()] as unknown as Record<string, string>[];
        for (const line of all) {
            if (line.key !== "hello") expect(line.target).toBeTruthy();
            for (const k of ["text", "solo", "duo", "guest", "member"]) {
                const t = line[k];
                if (t) expect(t.replace("{set}", "Legend of Blue Eyes White Dragon").replace("{rival}", "X".repeat(20)).replace("{packs}", "30").length).toBeLessThanOrEqual(140);
            }
        }
    });
});

describe("the tour that travels", () => {
    const who = { mode: "solo" as const, stage: 0, packs: 24 };
    beforeEach(() => {
        localStorage.clear();
        guide.reset();
    });
    /** Taps through whatever he's saying. */
    const hearOut = () => {
        while (guide.current()) guide.done();
    };

    it("starts on a fresh run's road and ends with a button to the packs", () => {
        expect(tourOnRoad("run-1", who, true)).toBe(true);
        expect(tourStep("run-1")).toBe("packs");
        const lines = welcomeLines("tour", who);
        expect(lines.at(-1)).toMatchObject({ go: { label: "Open Packs", href: "/packs?set=0" }, tour: { step: 1, of: 5 } });
    });

    it("leaves a run that's well under way alone", () => {
        expect(tourOnRoad("old-run", who, false)).toBe(false);
        expect(welcomed("tour", who)).toBe(true);
        expect(tourStep("old-run")).toBeNull();
    });

    it("leads on to the next screen as each step is done, then is over", () => {
        tourOnRoad("run-1", who, true);
        hearOut();
        // Saving the packs goes to the binder by itself: no line needed.
        tourDid("packs", "run-1", who, { quiet: true });
        expect(guide.current()).toBeNull();
        expect(tourStep("run-1")).toBe("binder");
        tourDid("binder", "run-1", who);
        expect(guide.current()).toMatchObject({ go: { href: "/deck-builder" }, tour: { step: 3, of: 5 } });
        hearOut();
        tourDid("deck", "run-1", who);
        expect(guide.current()?.go?.href).toBe("/record-match");
        hearOut();
        tourDid("duel", "run-1", who);
        expect(guide.current()?.go?.href).toBe("/rewards");
        hearOut();
        tourDid("rewards", "run-1", who);
        expect(guide.current()?.go?.href).toBe("/timeline");
        expect(tourStep("run-1")).toBeNull();
        expect(welcomed("tour", who)).toBe(true);
    });

    it("doesn't go back a step, and doesn't tour another run", () => {
        tourOnRoad("run-1", who, true);
        hearOut();
        tourDid("deck", "run-1", who);
        expect(tourStep("run-1")).toBe("duel");
        hearOut();
        tourDid("binder", "run-1", who);
        expect(guide.current()).toBeNull();
        tourDid("duel", "run-2", who);
        expect(tourStep("run-1")).toBe("duel");
        expect(tourOnRoad("run-2", who, true)).toBe(false);
    });

    it("reminds the player where they are when they come back to the road", () => {
        tourOnRoad("run-1", who, true);
        hearOut();
        tourDid("packs", "run-1", who, { quiet: true });
        expect(tourOnRoad("run-1", who, false)).toBe(true);
        expect(guide.current()?.go?.href).toBe("/collection");
    });

    it("can be skipped, and a replay starts it again on whichever run is shown next", () => {
        tourOnRoad("run-1", who, true);
        skipTour();
        expect(guide.current()).toBeNull();
        expect(tourOnRoad("run-1", who, true)).toBe(false);
        replayWelcome();
        expect(tourOnRoad("run-7", who, false)).toBe(true);
        expect(tourStep("run-7")).toBe("packs");
    });
});
