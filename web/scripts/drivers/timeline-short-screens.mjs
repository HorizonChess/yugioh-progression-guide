// The desktop timeline on a short screen (a phone turned sideways, a small laptop): nothing is pushed
// up under the top bar or drawn over something else. "Prepare Your Deck" shows whole, just below the
// bar, and every gold button can be scrolled to and tapped. A screen tall enough for it all keeps it
// all in view with no page scroll, as before.
//
//   APP_BASE=http://localhost:3107 node web/scripts/drivers/timeline-short-screens.mjs
import { BASE, STORE_KEY, launchBrowser, makeSave, outPath, seedStorage } from "./_lib.mjs";

// [width, height, fits without scrolling]
const SIZES = [[915, 412, false], [851, 393, false], [800, 360, false], [1024, 600, false], [1280, 720, true], [1440, 900, true]];
const save = makeSave({ currentSetIndex: 3 });

let failures = 0;
const check = (ok, name) => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
    if (!ok) failures++;
    return ok;
};

const browser = await launchBrowser();
for (const [width, height, fits] of SIZES) {
    const touch = width < 1280;
    const context = await browser.newContext({ viewport: { width, height }, ...(touch ? { isMobile: true, hasTouch: true } : {}) });
    const page = await context.newPage();
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
    await page.goto(`${BASE}/timeline/`, { waitUntil: "networkidle" });
    await page.locator(".cartouche-btn", { hasText: /prepare your deck/i }).waitFor({ timeout: 15000 });
    await page.waitForTimeout(800); // the lead button slides in from above

    const size = `${width}x${height}`;
    // On first sight: the lead button whole, below the bar, and the topmost thing where it is.
    const lead = await page.evaluate(() => {
        const btn = [...document.querySelectorAll(".cartouche-btn")].find((e) => /prepare your deck/i.test(e.textContent));
        const bar = document.querySelector("header.app-bar").getBoundingClientRect();
        const r = btn.getBoundingClientRect();
        const hit = (x, y) => { const t = document.elementFromPoint(x, y); return t === btn || btn.contains(t); };
        const ys = [r.top + r.height * 0.2, r.top + r.height / 2, r.bottom - r.height * 0.2];
        return { top: Math.round(r.top), bar: Math.round(bar.bottom), shown: ys.every((y) => [0.2, 0.5, 0.8].every((fx) => hit(r.left + r.width * fx, y))) };
    });
    check(lead.top >= lead.bar && lead.shown, `${size}: "Prepare Your Deck" shows whole below the top bar (top ${lead.top}, bar ends ${lead.bar})`);

    // Every gold button, scrolled to the way a person scrolls (the wheel; scrollIntoView would also move
    // a box the user can't scroll): nothing drawn over it, and a tap there lands on it.
    const inView = (b) => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; };
    for (const name of ["Prepare Your Deck", "Open Packs", "Play / Record"]) {
        const btn = page.locator(".cartouche-btn", { hasText: name });
        await page.mouse.move(width / 2, height - 20);
        await page.mouse.wheel(0, -3000);
        await page.waitForTimeout(400);
        for (let i = 0; i < 30 && !(await btn.evaluate(inView)); i++) {
            await page.mouse.wheel(0, 60);
            await page.waitForTimeout(120);
        }
        await page.waitForTimeout(400);
        const clear = await btn.evaluate((b) => {
            const r = b.getBoundingClientRect();
            const hit = (x, y) => { const t = document.elementFromPoint(x, y); return t === b || b.contains(t); };
            return r.top >= 0 && r.bottom <= innerHeight && [0.25, 0.5, 0.75].every((fx) => hit(r.left + r.width * fx, r.top + r.height / 2));
        });
        check(clear, `${size}: "${name}" can be scrolled to, with nothing over it`);
    }

    // A tall enough screen: no page scroll, as before.
    if (fits) {
        const scrolls = await page.evaluate(() => { const m = document.querySelector("header.app-bar ~ main main") ?? document.querySelector("main main"); return m.scrollHeight > m.clientHeight + 1; });
        check(!scrolls, `${size}: everything fits, no page scroll`);
    }
    if (failures) await page.screenshot({ path: outPath(`timeline-short-${size}.png`) });
    await context.close();
}
await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
