// Every filter dropdown in the collection's drawer and the deck builder keeps what you pick: it's set
// once, and is still set a second later (nothing late puts it back).
//
//   node scripts/drivers/filters-hold.mjs      (with the dev server and the API)
import { API } from "./_rival.mjs";
import { BASE, STORE_KEY, launchBrowser, makeSave, seedStorage } from "./_lib.mjs";

const set = "Metal Raiders", collection = {};
const { data } = await (await fetch(`${API}/api/cards?set=${encodeURIComponent(set)}`)).json();
for (const c of data.slice(0, 60)) {
    const p = c.card_sets.find((s) => s.set_name === set);
    collection[`${c.id}_${p.set_code}_${p.set_rarity}`] = 1;
}
let failures = 0;
const browser = await launchBrowser();
const sizes = [["desktop", { width: 1440, height: 900 }, {}], ["phone", { width: 412, height: 800 }, { isMobile: true, hasTouch: true }]];
await Promise.all(sizes.flatMap(([tag, viewport, opts]) => ["collection", "deck-builder"].map(async (route) => {
    const page = await browser.newPage({ viewport, ...opts });
    const save = { ...makeSave(), collection, currentSetIndex: 3 };
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
    await page.goto(`${BASE}/${route}/`, { waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    const open = page.getByRole("button", { name: /^Filters/ });
    if (await open.count()) await open.first().click();
    if (route === "collection") for (const g of await page.locator(".coll__drawer button.w-full.text-left").all()) await g.evaluate((el) => el.click());
    await page.waitForTimeout(500);
    const boxes = page.locator("[role=combobox]"), n = await boxes.count(), lost = [];
    for (let i = 0; i < n; i++) {
        const box = boxes.nth(i), name = await box.getAttribute("aria-label");
        if (await box.isDisabled()) { lost.push(`${name} disabled`); continue; }
        await box.scrollIntoViewIfNeeded();
        await page.waitForTimeout(150);
        await box.click();
        const row = page.locator("[role=option]").nth(1), want = await row.locator(".dd-opt__label").innerText();
        await row.click();
        const seen = new Set();
        for (let k = 0; k < 10; k++) { await page.waitForTimeout(100); seen.add(await box.locator(".dd__value").innerText()); }
        if ([...seen].join().toLowerCase() !== want.toLowerCase()) lost.push(`${name}: ${want} became ${[...seen].join(" > ")}`);
    }
    const ok = n > 0 && !lost.length;
    if (!ok) failures++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${tag} ${route}: ${n} dropdowns hold ${lost.join("; ")}`);
})));
await browser.close();
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
