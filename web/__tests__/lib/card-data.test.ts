/** @jest-environment node */
import { fetchCardsByIds } from "@/lib/api";

const card = (id: number) => ({ id, name: `Card ${id}`, card_images: [{ id, image_url: "", image_url_small: "", image_url_cropped: "" }] });
const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const idsIn = (url: string) => new URL(url, "http://site").searchParams.get("id")!.split(",").map(Number);

afterEach(() => jest.restoreAllMocks());

describe("card data", () => {
    it("asks our server, in batches short enough for any URL limit", async () => {
        const urls: string[] = [];
        jest.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
            const url = String(input);
            urls.push(url);
            return json({ data: idsIn(url).map(card) });
        });
        const ids = Array.from({ length: 450 }, (_, i) => 1000 + i);
        const cards = await fetchCardsByIds(ids);
        expect(cards).toHaveLength(450);
        expect(urls.every((u) => u.startsWith("/api/cards?id="))).toBe(true);
        expect(urls.map((u) => idsIn(u).length)).toEqual([200, 200, 50]);
    });

    it("falls back to YGOPRODeck where there is no server, and one failed batch loses only its own cards", async () => {
        jest.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
            const url = String(input);
            // No API here: the static host answers with a page.
            if (url.startsWith("/api/")) return new Response("<html>", { status: 404, headers: { "content-type": "text/html" } });
            const ids = idsIn(url);
            if (ids.includes(5000)) throw new TypeError("Failed to fetch");
            return json({ data: ids.map(card) });
        });
        const ids = Array.from({ length: 400 }, (_, i) => 5000 + i);
        const cards = await fetchCardsByIds(ids);
        expect(cards.map((c) => c.id)).toEqual(ids.slice(200));
    });
});

describe("card data in the site's own files", () => {
    const files: Record<string, unknown> = {
        "index.json": { chunks: [[11, 12], [13]], sets: { "Metal Raiders": 0 } },
        "cards-0.json": [card(11), card(12)], "cards-1.json": [card(13)], "set-0.json": [card(12), card(13)],
    };
    const site = async (missing: string[] = []) => {
        process.env.NEXT_PUBLIC_CARD_FILES = "/card-data/v1";
        jest.resetModules();
        const urls: string[] = [];
        jest.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
            const url = String(input), name = url.split("/").pop()!;
            urls.push(url);
            if (url.startsWith("/card-data/")) return missing.includes(name) ? new Response("<html>", { status: 404, headers: { "content-type": "text/html" } }) : json(files[name]);
            return json({ data: url.includes("set=") ? [card(99)] : idsIn(url).map(card) });
        });
        return { api: await import("@/lib/api"), urls };
    };
    afterEach(() => { delete process.env.NEXT_PUBLIC_CARD_FILES; });

    it("reads only the files it needs, once, and leaves the server alone", async () => {
        const { api, urls } = await site();
        expect((await api.fetchCardsByIds([12, 11])).map((c) => c.id)).toEqual([12, 11]);
        expect((await api.fetchCardsInSet("Metal Raiders")).map((c) => c.id)).toEqual([12, 13]);
        await api.fetchCardsByIds([11]);
        expect(urls).toEqual(["/card-data/v1/index.json", "/card-data/v1/cards-0.json", "/card-data/v1/set-0.json"]);
    });

    it("asks the server for what the files don't have, or when they're gone", async () => {
        const one = await site();
        expect((await one.api.fetchCardsByIds([13, 77])).map((c) => c.id)).toEqual([13, 77]);
        expect(one.urls.at(-1)).toBe("/api/cards?id=77");
        jest.restoreAllMocks();
        const gone = await site(["index.json"]);
        expect((await gone.api.fetchCardsByIds([11])).map((c) => c.id)).toEqual([11]);
        expect((await gone.api.fetchCardsInSet("Metal Raiders")).map((c) => c.id)).toEqual([99]);
    });
});
