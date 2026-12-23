import type { DuelCardView, DuelEvent, DuelView } from "@ygo/shared";
import { turnedOver } from "@/components/duel/turned";

const card = (uid: string, faceUp: boolean, code = 1): DuelCardView => ({ uid, code, faceUp, defense: !faceUp });
const side = (monsters: DuelCardView[], spells: DuelCardView[] = []) => ({ monsters, spells, field: null, pendulum: [] });
const view = (mine: DuelCardView[], theirs: DuelCardView[] = [], spells: DuelCardView[] = []) =>
    ({ me: side(mine, spells), opp: side(theirs), extraMonsters: [null, null] }) as unknown as DuelView;
const none = { up: false, down: false };

describe("turnedOver", () => {
    it("hears a card turned face-down, and one turned face-up", () => {
        expect(turnedOver(view([card("a", true)]), view([card("a", false)]), [])).toEqual({ up: false, down: true });
        // (The rival's Set card is hidden until it turns: its code is 0.)
        expect(turnedOver(view([], [card("b", false, 0)]), view([], [card("b", true, 7)]), [])).toEqual({ up: true, down: false });
    });
    it("leaves a Flip Summon and an activation to their own sounds", () => {
        const flip: DuelEvent = { k: "summon", side: "me", code: 1, how: "flip" };
        expect(turnedOver(view([card("a", false)]), view([card("a", true)]), [flip])).toEqual(none);
        const activate: DuelEvent = { k: "activate", side: "me", code: 1, uid: "s", link: 1 };
        expect(turnedOver(view([], [], [card("s", false)]), view([], [], [card("s", true)]), [activate])).toEqual(none);
    });
    it("is silent for a first look, a card arriving and a card that stays as it was", () => {
        expect(turnedOver(null, view([card("a", true)]), [])).toEqual(none);
        expect(turnedOver(view([]), view([card("a", false)]), [])).toEqual(none);
        expect(turnedOver(view([card("a", false)]), view([card("a", false)]), [])).toEqual(none);
    });
});
