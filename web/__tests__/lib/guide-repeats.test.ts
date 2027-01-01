import { RULE_ERAS } from "@ygo/shared";
import { arenaPlayer, meetLine, newlyLent, noDeckLine, practiceResult } from "@/lib/guide/arena";
import { haulLines, PRIORITY, resultLine, ruleLines, setDetails, type Line } from "@/lib/guide/lines";
import { guide } from "@/lib/guide/store";

const line = (key: string, more: Partial<Line> = {}): Line => ({ key, text: key, mood: "neutral", priority: PRIORITY.pull, ...more });
/** A new visit: the tab is new, the device the same. */
const newVisit = () => {
    guide.silence();
    sessionStorage.clear();
};

beforeEach(() => {
    jest.useFakeTimers({ now: new Date("2027-01-01T12:00:00Z") });
    localStorage.clear();
    guide.reset();
    window.history.replaceState(null, "", "/");
});
afterEach(() => jest.useRealTimers());

describe("a line cut off by a card's close-up", () => {
    it("doesn't come back once it was heard, however many cards are opened", () => {
        guide.say(line("welcome"));
        jest.advanceTimersByTime(2000);
        for (const card of [1, 2, 1]) {
            guide.focus(card, null);
            expect(guide.current()).toBeNull();
            guide.focus(null);
            expect(guide.current()).toBeNull();
        }
    });

    it("comes back if it was cut short, but only once", () => {
        guide.say(line("a long welcome that takes its time to type out"));
        jest.advanceTimersByTime(700);
        guide.focus(1, null);
        guide.focus(null);
        // Stepping to the next card closes one and opens another at once: that isn't a telling.
        guide.focus(2, null);
        guide.focus(null);
        expect(guide.current()?.key).toMatch(/long welcome/);
        jest.advanceTimersByTime(700);
        guide.focus(3, null);
        guide.focus(null);
        expect(guide.current()).toBeNull();
    });

    it("comes back once for its button, already written out", () => {
        const way = line("to the deck builder", { go: { label: "Go", href: "/deck-builder" } });
        guide.say(way);
        jest.advanceTimersByTime(2000);
        guide.focus(1, null);
        guide.focus(null);
        expect(guide.current()).toMatchObject({ key: "to the deck builder", told: true });
        expect(guide.written(guide.current())).toBe("to the deck builder".length);
        jest.advanceTimersByTime(2000);
        guide.focus(2, null);
        guide.focus(null);
        expect(guide.current()).toBeNull();
        expect(guide.say(way)).toBe(false);
    });
});

describe("a button never heard out", () => {
    it("can still be offered on the road", () => {
        const way = line("a way on to the deck builder, for later", { go: { label: "Go", href: "/deck-builder" } });
        guide.say(way);
        for (const card of [1, 2]) {
            jest.advanceTimersByTime(700);
            guide.focus(card, null);
            guide.focus(null);
        }
        expect(guide.current()).toBeNull();
        expect(guide.say(way)).toBe(true);
    });
});

describe("a line and the next screen", () => {
    it("stays behind once it was heard, and carries on typing where it was if not", () => {
        guide.at("/record-match");
        guide.say(line("result", { priority: PRIORITY.result }));
        guide.wrote(guide.current()!.at, 3);
        guide.at("/rewards");
        expect(guide.written(guide.current())).toBe(3);
        guide.wrote(guide.current()!.at, 6);
        guide.at("/timeline");
        expect(guide.current()).toBeNull();
    });

    it("leaves a word on an opponent in the arena", () => {
        guide.at("/bots-arena");
        guide.say(meetLine("joey"), { asked: true });
        guide.at("/timeline");
        expect(guide.current()).toBeNull();
    });

    it("doesn't say what was coming on a screen already left, or after he's sent off", () => {
        guide.soon(() => guide.say(line("late")), 900);
        window.history.replaceState(null, "", "/timeline");
        jest.advanceTimersByTime(1000);
        expect(guide.current()).toBeNull();
        guide.soon(() => guide.say(line("late")), 900);
        guide.silence();
        jest.advanceTimersByTime(1000);
        expect(guide.current()).toBeNull();
        guide.soon(() => guide.say(line("late")), 900);
        jest.advanceTimersByTime(1000);
        expect(guide.current()?.key).toBe("late");
    });

    it("keeps his word on the screen for after the packs opened over it", () => {
        guide.say(line("the altar", { target: ".rw-stage" }));
        guide.say(line("the tabs", { target: ".rw-tabs" }));
        guide.cover();
        expect(guide.current()).toBeNull();
        guide.say(line("pull", { card: 7 }));
        expect(guide.state()).toMatchObject({ line: { key: "pull" }, more: 0 });
        guide.dropCards();
        guide.uncover();
        expect(guide.state()).toMatchObject({ line: { key: "the altar" }, more: 1 });
    });

    it("doesn't talk about a flipped card once its pack has left the table", () => {
        guide.soon(() => guide.say(line("pull", { card: 7 })), 700, { card: true });
        guide.dropCards();
        jest.advanceTimersByTime(800);
        expect(guide.current()).toBeNull();
    });
});

describe("across visits", () => {
    it("rests a tip for a week, whoever asks", () => {
        expect(guide.say(meetLine("joey"), { asked: true })).toBe(true);
        newVisit();
        expect(guide.say(meetLine("joey"), { asked: true })).toBe(false);
        jest.setSystemTime(Date.now() + 8 * 86_400_000);
        expect(guide.say(meetLine("joey"), { asked: true })).toBe(true);
    });

    it("gives a run its news once, and another run its own", () => {
        const [rules] = ruleLines(RULE_ERAS[1]!, { run: "run-1" });
        for (const news of [rules!, noDeckLine("run-1")]) {
            newVisit();
            expect(guide.say(news)).toBe(true);
            newVisit();
            expect(guide.say(news)).toBe(false);
            expect(guide.say({ ...news, once: "run-2" })).toBe(true);
        }
    });

    it("still says a result it said on an earlier visit", () => {
        expect(guide.say(resultLine(false, { mode: "solo", streak: -1, next: "X" }))).toBe(true);
        newVisit();
        expect(guide.say(resultLine(false, { mode: "solo", streak: -1, next: "X" }))).toBe(true);
    });
});

describe("lines that fit the moment", () => {
    it("knows a duo result is confirmed by the time he cheers", () => {
        for (const streak of [1, 3]) for (const seed of [0, 1]) expect(resultLine(true, { mode: "duo", rival: "Kaiba", streak, seed }).text).not.toMatch(/once they|has to confirm/i);
    });

    it("takes turns with his words, and doesn't send anyone past the last set", () => {
        const win = (seed: number) => resultLine(true, { mode: "solo", streak: 1, next: "Spell Ruler", seed }).text;
        expect(win(0)).not.toBe(win(1));
        for (const won of [true, false]) for (const streak of [1, 2]) expect(resultLine(won, { mode: "solo", streak: won ? streak : -streak }).text).not.toMatch(/next set|\{|before \./);
    });

    it("doesn't call packs quiet with an Ultra Rare in them", () => {
        const card = { id: 1, name: "Some Ordinary Card", isNew: true, copies: 1 };
        expect(haulLines([{ ...card, rarity: "Ultra Rare" }], 0)).toEqual([]);
        expect(haulLines([{ ...card, rarity: "Rare" }], 0)).toHaveLength(1);
    });

    it("says to keep opening only when there are packs left to open", () => {
        const cards = [{ id: 5, name: "Some Ordinary Card" }, { id: 6, name: "Fissure" }];
        const said = (more: boolean) => [0, 1, 2, 3].map((seed) => setDetails("LOB", "x", cards, (id) => (id === 5 ? 1 : 0), 0, seed, more)!.text).join(" ");
        expect(said(true)).toMatch(/Keep opening/);
        expect(said(false)).not.toMatch(/Keep opening/);
    });

    it("says the rules changed with this set only when they did", () => {
        for (const era of RULE_ERAS.slice(1)) expect(ruleLines(era, { changed: false }).map((l) => l.text).join(" ")).not.toMatch(/changed|this set|start here|anymore\.$/);
    });

    it("keeps a guest's record apart from an account's", () => {
        const won = { joey: { won: 1, lost: 0, drawn: 0 } };
        practiceResult({});
        newlyLent([]);
        arenaPlayer("user-1");
        expect(practiceResult(won)).toBeNull();
        expect(newlyLent(["joey:dk"])).toEqual([]);
        arenaPlayer(null);
        expect(practiceResult(won)).toEqual({ who: "joey", won: true });
    });
});
