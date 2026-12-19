import { soundFor } from "@/lib/ui-sound";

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
