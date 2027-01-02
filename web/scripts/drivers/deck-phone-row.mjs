// The deck builder's top on phones: each count keeps room around its text, the row fits the screen, and Save's word fits its plate.
//   node scripts/drivers/deck-phone-row.mjs
import { BASE, launchBrowser, makeSave, outPath, seedStorage, STORE_KEY } from "./_lib.mjs";
// (The counts are written in: only their room is looked at.)
const decks = { usual: [46, 0, 15, 23, 17, 6], widest: [60, 15, 15, 22, 20, 18] };
let failures = 0;
const browser = await launchBrowser();
await Promise.all([360, 384, 412].map(async (width) => {
    for (const [name, counts] of Object.entries(decks)) {
        const save = makeSave({ currentSetIndex: 5 });
        const page = await browser.newPage({ viewport: { width, height: 800 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
        await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
        await page.goto(`${BASE}/deck-builder/`, { waitUntil: "domcontentloaded" });
        await page.locator(".dp-counts").waitFor({ timeout: 25000 });
        await page.waitForTimeout(1500);
        const m = await page.evaluate((counts) => {
            document.querySelectorAll(".dp-count b").forEach((b, i) => (b.textContent = counts[i]));
            const inside = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); };
            const chips = [...document.querySelectorAll(".dp-count")].map((c) => { const b = c.getBoundingClientRect(), t = inside(c); return { text: c.textContent, left: +(t.left - b.left).toFixed(1), right: +(b.right - t.right).toFixed(1) }; });
            const row = document.querySelector(".dp-counts"), last = row.lastElementChild.getBoundingClientRect(), save = document.querySelector(".dp-save").getBoundingClientRect(), word = inside(document.querySelector(".dp-save .cartouche-btn__label"));
            return { chips, edge: +(innerWidth - last.right).toFixed(1), save: [save.width, save.height, word.width, word.height].map(Math.round) };
        }, counts);
        const least = Math.min(...m.chips.flatMap((c) => [c.left, c.right])), ok = least >= 7 && m.edge >= 8;
        if (!ok) failures++;
        console.log(`${ok ? "PASS" : "FAIL"}  ${width} ${name}: least room ${least}, to the screen's edge ${m.edge}; save ${m.save}  ${m.chips.map((c) => `${c.text}:${c.left}`).join(" | ")}`);
        await page.screenshot({ path: outPath(`deck-row-${width}-${name}.png`), clip: { x: 0, y: 0, width, height: 240 } });
        await page.close();
    }
}));
await browser.close();
process.exit(failures ? 1 : 0);
