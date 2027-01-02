// The phone's tab bar: six equal columns with every word inside its own, off the screen's edges; and the deck builder with no
// cards says so across its width, with no scrollbar painted down the side. Pictures: out/even-tabs-<width>.png, -arena-<width>.png
//
//   node scripts/drivers/even-tabs.mjs
import { BASE, STORE_KEY, launchBrowser, makeSave, outPath, seedStorage } from "./_lib.mjs";

const browser = await launchBrowser();
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok) failures++; };
for (const width of [320, 360, 390, 430, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 740 }, isMobile: width < 768, hasTouch: width < 768, deviceScaleFactor: 2 });
    const save = makeSave({ currentSetIndex: 0, collection: {} });
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
    if (width < 768) {
        await page.goto(`${BASE}/deck-builder/`, { waitUntil: "networkidle" });
        await page.locator(".dp-empty", { hasText: "No cards match" }).waitFor({ timeout: 60000 });
        const at = await page.evaluate(() => {
            const range = document.createRange();
            return {
                tabs: [...document.querySelectorAll(".phone-tabs > *")].map((e) => {
                    range.selectNodeContents(e);
                    const word = [...e.childNodes].find((n) => n.nodeType === 3);
                    range.selectNode(word);
                    const c = e.getBoundingClientRect(), w = range.getBoundingClientRect();
                    return { text: word.textContent, mid: c.x + c.width / 2, width: c.width, left: w.left - c.left, right: c.right - w.right, edge: Math.min(w.left, innerWidth - w.right) };
                }),
                empty: [...document.querySelectorAll(".dp-empty")].at(-1).getBoundingClientRect().height,
                bars: [...document.querySelectorAll(".dp-deck")].filter((e) => getComputedStyle(e).scrollbarWidth !== "none").map((e) => e.className),
            };
        });
        const gaps = at.tabs.slice(1).map((t, i) => t.mid - at.tabs[i].mid);
        check(Math.max(...gaps) - Math.min(...gaps) < 1, `${width}: the tabs are evenly spaced (${gaps.map((g) => g.toFixed(0)).join(", ")})`);
        const tight = Math.min(...at.tabs.flatMap((t) => [t.left, t.right])), edge = Math.min(...at.tabs.map((t) => t.edge));
        check(tight >= 1 && edge >= 10, `${width}: every word inside its column (${tight.toFixed(1)}px to spare), ${edge.toFixed(1)}px off the screen's edge`);
        check(at.empty < 60, `${width}: "No cards match." on one line`);
        check(!at.bars.length, `${width}: no scrollbar painted ${at.bars.join(" | ")}`);
        await page.screenshot({ path: outPath(`even-tabs-${width}.png`) });
    }
    if (width !== 430) {
        await page.goto(`${BASE}/bots-arena/`, { waitUntil: "networkidle" });
        await page.waitForTimeout(1500);
        // Every name in one size, and no word wider than the tile's carved frame.
        const names = await page.evaluate(() => [...document.querySelectorAll(".op-tile__name")].map((e) => {
            const range = document.createRange();
            range.selectNodeContents(e);
            const tile = e.closest(".op-tile").getBoundingClientRect(), rects = [...range.getClientRects()];
            return { name: e.textContent, size: getComputedStyle(e).fontSize, room: Math.min(...rects.map((r) => Math.min(r.left - tile.left, tile.right - r.right))) };
        }));
        const sizes = [...new Set(names.map((n) => n.size))], worst = names.sort((a, b) => a.room - b.room).slice(0, 4);
        check(sizes.length === 1, `${width}: the arena's names are all one size (${sizes.join(", ")})`);
        check(worst[0].room >= 11, `${width}: they keep off the carved frame (${worst.map((n) => `${n.name} ${n.room.toFixed(1)}`).join(", ")})`);
        await page.screenshot({ path: outPath(`even-tabs-arena-${width}.png`) });
    }
    await page.close();
}
await browser.close();
process.exit(failures ? 1 : 0);
