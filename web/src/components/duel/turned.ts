import type { DuelCardView, DuelEvent, DuelView } from "@ygo/shared";

/** Every card on the field, by uid, and whether its face shows (the same test the board draws it by). */
function faces(view: DuelView): Map<string, boolean> {
    const cards: (DuelCardView | null | undefined)[] = view.extraMonsters.map((x) => x?.card);
    for (const s of [view.me, view.opp]) cards.push(...s.monsters, ...s.spells, s.field, ...s.pendulum);
    return new Map(cards.flatMap((c) => (c ? [[c.uid, c.faceUp && c.code > 0] as const] : [])));
}

/**
 * Whether a card on the field turned face-up, or face-down, between two views: a face-down monster
 * attacked, Book of Moon, a card turned by an effect. A Flip Summon and an activation turn a card
 * too, but they have fuller sounds of their own (sfx.flip, sfx.activate), so they aren't counted.
 */
export function turnedOver(before: DuelView | null, after: DuelView, events: DuelEvent[]): { up: boolean; down: boolean } {
    const turned = { up: false, down: false };
    if (!before) return turned;
    const activated = new Set(events.flatMap((e) => (e.k === "activate" && e.uid ? [e.uid] : [])));
    // (A summon's event names the card, not its uid: one Flip Summon accounts for one card turned up.)
    let flipSummons = events.filter((e) => e.k === "summon" && e.how === "flip").length;
    const was = faces(before);
    for (const [uid, up] of faces(after)) {
        if (!was.has(uid) || was.get(uid) === up) continue;
        if (!up) turned.down = true;
        else if (!activated.has(uid) && flipSummons-- <= 0) turned.up = true;
    }
    return turned;
}
