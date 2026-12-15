// The timeline's gold "Prepare Your Deck" cartouche keeps its label on the plate's face: inside the
// raised rim (the face is about 9%..91% of the picture across, 20%..80% down), never spilling over
// the right rim. Checked at desktop, tablet and phone-in-desktop-site sizes, with the Cinzel font
// loaded and with it failing to load (the wider fallback face shows instead), and with the text
// alone made bigger, as a phone's text-size setting does (Android's font scaling, Samsung Internet
// and Firefox text size enlarge the letters but not the button's box).
//
//   APP_BASE=http://localhost:3107 node web/scripts/drivers/cartouche-fit.mjs
import { BASE, STORE_KEY, launchBrowser, makeSave, outPath, seedStorage } from "./_lib.mjs";

const SIZES = [[1440, 900], [1280, 800], [1108, 692], [1024, 768], [768, 1024], [980, 1800]];
const FACE = { left: 0.09, right: 0.91, top: 0.2, bottom: 0.8 };
const save = makeSave({ currentSetIndex: 3 });

let failures = 0;
const browser = await launchBrowser();
for (const fontLoads of [true, false]) {
    for (const [width, height] of SIZES) {
        const phone = width < 1280;
        const context = await browser.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
        const page = await context.newPage();
        await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
        if (!fontLoads) await page.route(/\.woff2(\?|$)/, (r) => (/cinzel/i.test(r.request().url()) ? r.abort() : r.continue()));
        await page.goto(`${BASE}/timeline/`, { waitUntil: "networkidle" });
        const button = page.locator(".cartouche-btn", { hasText: /prepare your deck/i });
        await button.waitFor({ timeout: 15000 });
        await page.evaluate(() => document.fonts.ready);
        const base = await button.locator(".cartouche-btn__label").evaluate((l) => parseFloat(getComputedStyle(l).fontSize));
        for (const textScale of [1, 1.3, 1.5]) {
            const m = await button.evaluate((b, size) => {
                const label = b.querySelector(".cartouche-btn__label");
                label.style.fontSize = `${size}px`;
                const range = document.createRange();
                range.selectNodeContents(label);
                const t = range.getBoundingClientRect(), p = b.getBoundingClientRect();
                return { left: (t.left - p.left) / p.width, right: (t.right - p.left) / p.width, top: (t.top - p.top) / p.height, bottom: (t.bottom - p.top) / p.height };
            }, base * textScale);
            const ok = m.left >= FACE.left && m.right <= FACE.right && m.top >= FACE.top && m.bottom <= FACE.bottom;
            const name = `${width}x${height}, Cinzel ${fontLoads ? "loaded" : "failed"}, text x${textScale}`;
            const pct = (n) => `${Math.round(n * 100)}%`;
            console.log(`${ok ? "PASS" : "FAIL"}  ${name}: label spans ${pct(m.left)}..${pct(m.right)} across, ${pct(m.top)}..${pct(m.bottom)} down`);
            if (!ok) {
                failures++;
                await button.screenshot({ path: outPath(`cartouche-fit-${width}x${height}-${fontLoads ? "font" : "nofont"}-x${textScale}.png`) });
            }
        }
        await context.close();
    }
}
await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
