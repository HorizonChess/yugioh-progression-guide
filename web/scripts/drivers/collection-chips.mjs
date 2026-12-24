// The pack chips over the collection's wall: a tap takes you to that pack's cards and stays there, with
// its chip lit all the way (not the packs passed on the way), however fast the taps come; scrolling by
// hand lights the pack you're in.
//
//   NEXT_PUBLIC_API_URL=http://localhost:4100 npm run dev -w web      (and the API, for the cards)
//   node web/scripts/drivers/collection-chips.mjs

import { API } from "./_rival.mjs";
import { BASE, STORE_KEY, launchBrowser, makeSave, outPath, seedStorage } from "./_lib.mjs";

const SETS = ["Legend of Blue Eyes White Dragon", "Metal Raiders", "Spell Ruler", "Pharaoh's Servant", "Labyrinth of Nightmare", "Legacy of Darkness"];
const collection = {};
const PER = Number(process.env.PER ?? 40);
for (const set of SETS) {
    const { data } = await (await fetch(`${API}/api/cards?set=${encodeURIComponent(set)}`)).json();
    for (const c of data.slice(0, PER)) {
        const print = c.card_sets.find((s) => s.set_name === set);
        collection[`${c.id}_${print.set_code}_${print.set_rarity}`] = 1;
    }
}
let failures = 0;
const check = (ok, label) => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
    if (!ok) failures++;
};
const browser = await launchBrowser();
await Promise.all([["desktop", { width: 1440, height: 900 }, {}], ["phone", { width: 412, height: 800 }, { isMobile: true, hasTouch: true }]].map(async ([tag, viewport, opts]) => {
    const page = await browser.newPage({ viewport, ...opts }), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const save = { ...makeSave(), collection, currentSetIndex: 6 };
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
    await page.goto(`${BASE}/collection/`, { waitUntil: "networkidle" });
    await page.locator(".cvault").first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(1200);
    const watch = () => page.evaluate(() => {
        window.__lit = [];
        const until = performance.now() + 2200;
        const look = () => {
            const on = document.querySelector(".cscroll__chip--on")?.dataset.chip;
            if (on !== window.__lit.at(-1)) window.__lit.push(on);
            if (performance.now() < until) requestAnimationFrame(look);
        };
        look();
    });
    /** Whether the pack's first card is in the row at the top of the view, right under the chips. */
    const at = (key) => page.evaluate((k) => {
        const foot = document.querySelector(".cscroll__chips").getBoundingClientRect().bottom;
        const first = document.querySelector(`.cvault[data-chapter="${k}"]`);
        if (!first) return "not drawn";
        const off = Math.round(first.getBoundingClientRect().top - foot);
        return Math.abs(off) < 12 ? k : `${off}px off`;
    }, key);
    const tap = (key) => page.locator(`[data-chip="${key}"]`).evaluate((el) => el.click());
    const keys = await page.locator(".cscroll__chip").evaluateAll((els) => els.map((e) => e.dataset.chip));
    console.log(`      ${tag} chips: ${keys.join(" ")}`);
    for (const key of [keys[1], keys[4], keys[2], keys[0], keys[3]]) {
        const from = await page.locator(".cscroll__chip--on").getAttribute("data-chip");
        await watch();
        await tap(key);
        await page.waitForTimeout(2400);
        const lit = await page.evaluate(() => window.__lit), where = await at(key);
        check(where === key && lit.join() === [from, key].filter((k, i, a) => k !== a[i - 1]).join(), `${tag}: ${from} to ${key} (at ${where}; lit ${lit.join(">")})`);
    }
    // Two taps, the second before the first has arrived.
    await tap(keys[1]);
    await page.waitForTimeout(150);
    await tap(keys[4]);
    await page.waitForTimeout(2400);
    check((await at(keys[4])) === keys[4], `${tag}: a second tap wins (at ${await at(keys[4])})`);
    // By hand, back to the top.
    await page.locator(".cscroll").evaluate((el) => {
        el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -100 }));
        el.scrollTo({ top: 0, behavior: "instant" });
    });
    await page.waitForTimeout(600);
    check((await page.locator(".cscroll__chip--on").getAttribute("data-chip")) === keys[0], `${tag}: scrolling by hand lights the pack you're in`);
    await page.screenshot({ path: outPath(`collection-chips-${tag}.png`) });
    // A chip tapped while searching: the search clears, and you land on that pack.
    if (tag === "phone") await page.getByRole("button", { name: "Search your cards" }).click();
    await page.getByRole("textbox", { name: "Search your cards" }).fill("dragon");
    await page.waitForTimeout(500);
    await tap("SRL");
    await page.waitForTimeout(1500);
    const lit = () => page.locator(".cscroll__chip--on").getAttribute("data-chip");
    check((await at("SRL")) === "SRL" && (await lit()) === "SRL", `${tag}: a chip tapped while searching (at ${await at("SRL")}, lit ${await lit()})`);
    // A pack picked in the binder is where the scroll view opens.
    await page.getByRole("button", { name: tag === "phone" ? "Switch to binder view" : "Binder", exact: true }).click();
    await page.waitForTimeout(900);
    await page.locator(".binder-tab").nth(4).evaluate((el) => el.click());
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: tag === "phone" ? "Switch to scroll view" : "Scroll", exact: true }).click();
    await page.waitForTimeout(1500);
    check((await at("LON")) === "LON" && (await lit()) === "LON", `${tag}: binder to scroll keeps the pack (at ${await at("LON")}, lit ${await lit()})`);
    // The Filters drawer's own Set filter: only that pack's cards, and they stay.
    await page.getByRole("button", { name: /^Filters/ }).click();
    await page.locator(".coll__drawer").getByRole("button", { name: "Set", exact: true }).click();
    await page.waitForTimeout(400);
    await page.locator(".coll__drawer").getByRole("combobox", { name: "Set", exact: true }).click();
    await page.getByRole("option", { name: "Metal Raiders", exact: true }).click();
    const seen = new Set();
    for (let i = 0; i < 12; i++) {
        await page.waitForTimeout(150);
        if (i > 2) seen.add(await page.locator(".cvault figcaption b").evaluateAll((els) => [...new Set(els.map((e) => e.textContent.split("-")[0]))].join()));
    }
    check([...seen].join("|") === "MRD", `${tag}: the Set filter shows only that pack, steadily (${[...seen].join("|")})`);
    check(errors.length === 0, `${tag}: no page errors ${errors.join(" | ")}`);
}));
await browser.close();
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
