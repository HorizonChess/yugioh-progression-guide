import { BORROWABLE, STARTER_DECKS, borrowable, borrowedDeck } from "@ygo/shared";
import { guestPracticeStanding } from "@/lib/duel-client";

describe("decks borrowed from duelists", () => {
    it("starts with Yugi's and Kaiba's from Duelist Kingdom, and adds those won", () => {
        expect(borrowable([])).toEqual(["yami_yugi:dk", "kaiba:dk"]);
        expect(borrowable(["joey:bc", "nobody:dk"])).toEqual(["yami_yugi:dk", "kaiba:dk", "joey:bc"]);
        expect(STARTER_DECKS.every((k) => BORROWABLE.includes(k))).toBe(true);
    });

    it("every deck that can be borrowed is a real one of a legal size", () => {
        for (const key of BORROWABLE) {
            const b = borrowedDeck(key);
            expect(b).toBeDefined();
            expect(b!.deck.main.length).toBeGreaterThanOrEqual(40);
            expect(b!.deck.main.length).toBeLessThanOrEqual(60);
        }
        expect(borrowedDeck("joey:nope")).toBeUndefined();
    });

    it("a guest's record from before decks were lent gives the first deck of everyone beaten", async () => {
        localStorage.setItem("ygo-bot-record", JSON.stringify({ record: { joey: { won: 2, lost: 1, drawn: 0 }, mai: { won: 0, lost: 3, drawn: 0 }, bot: { won: 4, lost: 0, drawn: 0 } }, counted: [] }));
        const { beaten, record } = await guestPracticeStanding();
        expect(beaten).toEqual(["joey:dk"]);
        expect(record.joey?.won).toBe(2);
        localStorage.setItem("ygo-bot-record", JSON.stringify({ record: { joey: { won: 1, lost: 0, drawn: 0 } }, counted: [], beaten: ["joey:bc"] }));
        expect((await guestPracticeStanding()).beaten).toEqual(["joey:bc"]);
    });
});
