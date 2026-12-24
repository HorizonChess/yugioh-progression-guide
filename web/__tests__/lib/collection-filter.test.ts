import { DEFAULT_FILTERS } from "@/components/collection/CollectionFilters";
import { filterCollection } from "@/lib/collection-filter";
import type { Card } from "@/lib/api";

const LOB = "Legend of Blue Eyes White Dragon", MRD = "Metal Raiders";
const print = (set_name: string, set_code: string) => ({ set_name, set_code, set_rarity: "Common", set_rarity_code: "", set_price: "0" });
const card = (id: number, ...card_sets: ReturnType<typeof print>[]) => ({ id, name: `Card ${id}`, type: "Normal Monster", desc: "", race: "Warrior", card_sets, card_images: [] }) as unknown as Card;

// Collections hold a pulled card under its set's code ("LOB"); its printings carry the card's own ("LOB-EN001").
const CARDS = [card(1, print(LOB, "LOB-EN001")), card(2, print(MRD, "MRD-EN001")), card(3, print(LOB, "LOB-EN003"), print(MRD, "MRD-EN003"))];
const inSet = (set: string, collection: Record<string, number>) => filterCollection(collection, CARDS, { ...DEFAULT_FILTERS, set }).map((e) => e.key);

it("filters pulled cards by the set they came from", () => {
    const owned = { "1_LOB_Common": 1, "2_MRD_Common": 1, "3_MRD_Common": 2 };
    expect(inSet(LOB, owned)).toEqual(["1_LOB_Common"]);
    expect(inSet(MRD, owned)).toEqual(["2_MRD_Common", "3_MRD_Common"]);
});

it("filters cards kept under a printing's full code, and imported ones by any set they're in", () => {
    expect(inSet(LOB, { "1_LOB-EN001_Starlight Rare": 1 })).toHaveLength(1);
    expect(inSet(MRD, { "1_LOB-EN001_Starlight Rare": 1 })).toHaveLength(0);
});
