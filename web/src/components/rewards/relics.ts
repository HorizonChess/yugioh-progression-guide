import { resolvePrizeKind, type PrizeId } from "@/lib/rewards";

/*
 * The relics on the rewards altar: one object per prize kind, modelled and
 * rendered in Blender (tools/blender/render_relics.py, packed for the site by
 * scripts/images/relic-art.mjs into public/ui/rewards). Snatch Steal's is a
 * redraw of the card's scene, the thief making off with the sack, from the
 * image generator (tools/comfy). A relic that opens when
 * its reward is claimed (a lid, a seal, a spin) also has its opening, as a strip
 * of frames that rewards.css steps through.
 */

const ART = "/ui/rewards";
/** How many frames an opening strip holds, and how much wider than the still each one looks (render_relics.py). */
export const OPENING_FRAMES = 10;

/** The padlock over a reward you can't claim here. */
export const LOCK = `${ART}/lock.webp`;
/** The stone altar the relics hover over. */
export const ALTAR = `${ART}/altar.webp`;

/** The wax's colour follows the wildcard's rarity, matching the rarity colours elsewhere. */
const WILD: Partial<Record<PrizeId, string>> = {
    "wildcard-common": "wild-common",
    "wildcard-rare": "wild-rare",
    "wildcard-super": "wild-super",
    "wildcard-ultra": "wild-ultra",
    "wildcard-ultimate-secret": "wild-secret",
};

/** The relic for a prize: its still, its opening's frames when it has one, and whether it stands on the altar (figures) instead of hovering over it. */
export function relicFor(prizeId: PrizeId): { still: string; opening?: string; stands: boolean } {
    const [name, opens] = ((): [string, boolean] => {
        switch (resolvePrizeKind(prizeId)) {
            case "pity": return ["chest-silver", true];
            case "tournament": return ["chest-gold", true];
            case "wildcard": return [WILD[prizeId] ?? "wild-common", true];
            case "starlight": return ["star", true];
            case "ban": return ["decree", true];
            case "unban": return ["decree-broken", true];
            case "spin": return ["wheel", true];
            case "snatch": return ["snatch", false];
            case "redoer": return ["ticket", false];
        }
    })();
    return { still: `${ART}/${name}.webp`, opening: opens ? `${ART}/${name}-open.webp` : undefined, stands: name === "snatch" };
}

const RARITY_WORDS: Partial<Record<PrizeId, string>> = {
    "wildcard-rare": "Rare",
    "wildcard-super": "Super Rare",
    "wildcard-ultra": "Ultra Rare",
    "wildcard-ultimate-secret": "Ultimate or Secret Rare",
};

/** What a prize does, in a sentence. */
export function prizeDoes(prizeId: PrizeId, redoerNote: string): string {
    switch (resolvePrizeKind(prizeId)) {
        case "pity": return "Three packs of the set you just finished, for the match you lost.";
        case "tournament": return "Three packs of the latest tournament set released before this one.";
        case "wildcard": return prizeId === "wildcard-common" ? "Pick any Common from the pack you won." : `Pick any card of ${RARITY_WORDS[prizeId]} or below from the pack you won.`;
        case "starlight": return "Any card released up to this pack (its own cards too), as a Starlight Rare.";
        case "ban": return "Name a card neither of you can put in a deck.";
        case "unban": return "Lift one ban.";
        case "spin": return "A spin of the Winner's Wheel.";
        case "snatch": return "Copy a card from your rival's binder. They keep theirs.";
        case "redoer": return redoerNote;
    }
}
