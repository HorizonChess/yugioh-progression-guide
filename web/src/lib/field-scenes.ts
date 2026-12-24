/*
 * What a Field Spell turns the duel into: its picture becomes the battlefield (any Field Spell's:
 * components/duel/FieldScene.tsx), and those listed here give the air over it a colour and movement.
 */

export type FieldKind = "dark" | "sea" | "forest" | "mountain" | "meadow" | "desert" | "tomb" | "sky" | "fire" | "city" | "magic";

const CARDS: Record<FieldKind, number[]> = {
    // Yami, Mystic Plasma Zone, Pandemonium, Dark Sanctuary
    dark: [59197169, 18161786, 94585852, 16625614],
    // Umi, Umiiruka, A Legendary Ocean
    sea: [22702055, 82999629, 295517],
    // Forest, Gaia Power
    forest: [87430998, 56594520],
    // Mountain, Rising Air Current, Harpies' Hunting Ground
    mountain: [50913601, 45778932, 75782277],
    // Sogen
    meadow: [86318356],
    // Wasteland
    desert: [23424603],
    // Necrovalley, Mausoleum of White, Mound of the Bound Creator
    tomb: [47355498, 24382602, 269012],
    // The Sanctuary in the Sky, Luminous Spark, Chorus of Sanctuary
    sky: [56433456, 81777047, 81380218],
    // Molten Destruction
    fire: [19384334],
    // Skyscraper
    city: [63035430],
    // The Seal of Orichalcos, Fusion Gate, Centrifugal Field, Magnetic Field, Array of Revealing Light
    magic: [48179391, 33550694, 1801154, 4740489, 69296555],
};
const KINDS = new Map((Object.entries(CARDS) as [FieldKind, number[]][]).flatMap(([kind, codes]) => codes.map((c) => [c, kind] as const)));

/** The kind of place a Field Spell is, if it's one we know. */
export const fieldKind = (code: number): FieldKind | null => KINDS.get(code) ?? null;
