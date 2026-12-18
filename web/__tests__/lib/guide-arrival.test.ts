import { cardTip, resolve, setListHref } from "@/lib/guide/lines";

// Stages (data/guide/timeline.json): SOD = 11, DB = 17, CRV = 18, RP01 = 34.
const SOD = 11, DB = 17, CRV = 18, RP01 = 34;

describe("a line about a card that isn't out yet says when it comes", () => {
    it("names the set, and the name is a link to that set's card list", () => {
        const said = resolve("Charity arrives in {set:DB}, and then...", SOD)!;
        expect(said.text).toBe("Charity arrives in Dark Beginning 2, and then...");
        expect(said.links).toEqual([{ at: 19, length: "Dark Beginning 2".length, href: setListHref(DB) }]);
        expect(said.text.substr(19, said.links[0]!.length)).toBe("Dark Beginning 2");
    });

    it("or says it loosely, counted from where the player stands", () => {
        expect(resolve("It comes {when:DB}.", SOD)!.text).toBe("It comes in six sets.");
        expect(resolve("It comes {when:DB}.", DB - 2)!.text).toBe("It comes in two sets.");
        expect(resolve("{When:DB} it comes.", DB - 1)!.text).toBe("Next set it comes.");
        expect(resolve("It comes {when:DB}.", SOD)!.links).toEqual([]);
    });

    it("no longer holds once that set is here", () => {
        expect(resolve("It comes {when:DB}.", DB)).toBeNull();
        expect(resolve("Arrives in {set:DB}.", DB + 3)).toBeNull();
        expect(resolve("A set that isn't on the timeline: {set:NOPE}.", 0)).toBeNull();
    });

    it("leaves a line with nothing to say about later sets as it is", () => {
        expect(resolve("Draw two cards. {name} is ready!", 0)).toEqual({ text: "Draw two cards. {name} is ready!", links: [] });
    });

    it("Dragon's Mirror: King Dragun waits on Lord of D., linked until Retro Pack is here, then silence", () => {
        const mirror = { id: 71490127, name: "Dragon's Mirror" };
        const tip = cardTip(mirror, CRV)!;
        expect(tip.text).toMatch(/Lord of D\., who arrives in Retro Pack/);
        expect(tip.links).toEqual([expect.objectContaining({ href: setListHref(RP01) })]);
        expect(tip.text.length).toBeLessThanOrEqual(140);
        expect(cardTip(mirror, RP01)).toBeNull();
    });

    it("Horus LV8: the Royal Decree line is one of two, and only the other is left once Decree is out", () => {
        const horus = { id: 48229808, name: "Horus the Black Flame Dragon LV8" };
        const before = [0, 1].map((seed) => cardTip(horus, SOD, seed)!.text);
        expect(before).toEqual(expect.arrayContaining([expect.stringMatching(/Jinzo/), expect.stringMatching(/Royal Decree comes in six sets/)]));
        expect([0, 1].map((seed) => cardTip(horus, DB, seed)!.text)).toEqual([expect.stringMatching(/Jinzo/), expect.stringMatching(/Jinzo/)]);
    });
});
