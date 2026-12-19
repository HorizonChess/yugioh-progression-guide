import { soundFor, wheelClicks } from "@/lib/ui-sound";

const el = (html: string, pick: string) => {
    document.body.innerHTML = html;
    return document.querySelector(pick)!;
};

describe("which sound a control makes", () => {
    it("goes by what the control is", () => {
        expect(soundFor(el("<button><span id=x>Go</span></button>", "#x"))).toBe("tap");
        expect(soundFor(el('<a href="/packs" id=x>Packs</a>', "#x"))).toBe("page");
        expect(soundFor(el('<div role="option" id=x>One</div>', "#x"))).toBe("pick");
        expect(soundFor(el('<button role="combobox" aria-expanded="false" id=x>Deck</button>', "#x"))).toBe("open");
        expect(soundFor(el('<button role="combobox" aria-expanded="true" id=x>Deck</button>', "#x"))).toBe("back");
        expect(soundFor(el('<button role="tab" id=x>Tab</button>', "#x"))).toBe("pick");
    });

    it("is what data-sound says, and nothing for none, a disabled control, plain text or the duel", () => {
        expect(soundFor(el('<button data-sound="confirm" id=x>Save</button>', "#x"))).toBe("confirm");
        expect(soundFor(el('<div data-sound="none"><button id=x>Quiet</button></div>', "#x"))).toBeNull();
        expect(soundFor(el("<button disabled id=x>No</button>", "#x"))).toBeNull();
        expect(soundFor(el('<div role="option" aria-disabled="true" id=x>Locked</div>', "#x"))).toBeNull();
        expect(soundFor(el("<p id=x>Words</p>", "#x"))).toBeNull();
        expect(soundFor(el('<div class="df-arena"><button id=x>Attack</button></div>', "#x"))).toBeNull();
    });
});

describe("wheelClicks", () => {
    const EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];
    it("clicks once per divider at the slow end, in order, within the spin", () => {
        const clicks = wheelClicks(5 * 360 + 200, 45, 3600, EASE, 22.5);
        expect(clicks.length).toBeGreaterThan(8);
        expect(clicks.every((t, i) => t > 0 && t <= 3.6 && (i === 0 || t > clicks[i - 1]!))).toBe(true);
        // Slowing: the last gap is far longer than the first.
        expect(clicks[clicks.length - 1]! - clicks[clicks.length - 2]!).toBeGreaterThan((clicks[1]! - clicks[0]!) * 2);
    });
    it("never packs clicks closer than the gap while the wheel is fast", () => {
        const clicks = wheelClicks(5 * 360, 30, 3600, EASE, 15, 0.045);
        expect(clicks.every((t, i) => i === 0 || t - clicks[i - 1]! >= 0.045 - 1e-9)).toBe(true);
    });
    it("is silent for a wheel that doesn't reach a divider", () => {
        expect(wheelClicks(10, 45, 1000, EASE, 22.5)).toEqual([]);
    });
});
