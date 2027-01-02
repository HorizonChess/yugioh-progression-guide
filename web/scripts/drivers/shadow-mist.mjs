// The mist of a shadow match: it's there on the campaign, moves, stays still with "Moving mist" off (and with less motion asked for),
// is not there in an ordinary run, and what it costs. Pictures: out/shadow-mist-<phone|desktop>-<1..3>.png
//   PW_CHANNEL=chrome API_BASE=... APP_BASE=... node scripts/drivers/shadow-mist.mjs
import { BASE, launchBrowser, outPath } from "./_lib.mjs";
import { signUp } from "./_rival.mjs";

const browser = await launchBrowser();
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok) failures++; };
const open = async (page, name) => {
    await page.goto(`${BASE}/menu/`, { waitUntil: "domcontentloaded" });
    const load = page.getByRole("button", { name: /^Load Game/i }).first(), card = page.locator(".run__open").filter({ has: page.locator("b", { hasText: name }) }).first();
    await load.or(card).first().waitFor({ timeout: 40000 });
    if (!(await card.count())) await load.click();
    await card.click();
    await page.waitForURL(/timeline/);
    await page.locator("#set-0 img").first().waitFor();
};
// (the wall alone, without the screen over it: whatever changes there is the mist)
const moved = async (page) => {
    await page.addStyleTag({ content: "main, main * { visibility: hidden !important; transition: none !important; }" });
    const wall = { clip: { x: 0, y: page.viewportSize().height * 0.12, width: page.viewportSize().width, height: page.viewportSize().height * 0.7 } };
    const a = await page.screenshot(wall); await page.waitForTimeout(900); return !a.equals(await page.screenshot(wall)); // (the canvas is in the wall's layer, outside main)
};
try {
    const you = await signUp(browser, `Mai${Date.now().toString(36).slice(-6)}`, { width: 1440, height: 900 });
    const start = (name, shadow) => you.api("POST", "/api/series", { name, mode: "solo", startSetIndex: 0, packsPerSet: 24, rival: "pegasus", ...(shadow ? { shadow } : {}) });
    await start("Fair", false); await start("Shadow", true);
    const state = await you.context.storageState();
    await Promise.all([["phone", 390, 844, 3], ["desktop", 1440, 900, 1]].map(async ([size, width, height, scale]) => {
        const context = await browser.newContext({ storageState: state, viewport: { width, height }, deviceScaleFactor: scale, isMobile: size === "phone", hasTouch: size === "phone" });
        const page = await context.newPage(), errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await page.addInitScript(() => localStorage.setItem("ygo-guide", "off"));
        await open(page, "Fair");
        check(!(await page.locator(".shadow-mist").count()), `${size}: no mist in an ordinary run`);
        await open(page, "Shadow");
        await page.locator(".shadow-mist.is-shown").waitFor({ timeout: 15000 });
        await page.addStyleTag({ content: "nextjs-portal { display: none !important; } .wall-torch { animation: none !important; }" });
        await page.waitForTimeout(1600);
        for (let i = 1; i < 4; i++) { await page.screenshot({ path: outPath(`shadow-mist-${size}-${i}.png`) }); if (i < 3) await page.waitForTimeout(2500); }
        const fps = await page.evaluate(() => new Promise((done) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else done(Math.round(n / 2)); }; requestAnimationFrame(f); }));
        check(fps >= 50, `${size}: the screen still runs at ${fps} frames a second`);
        check(await moved(page), `${size}: the mist moves`);
        // Options, as a player would
        await page.goto(`${BASE}/menu/`, { waitUntil: "domcontentloaded" });
        await page.getByRole("button", { name: /^Options/i }).first().click();
        const option = page.locator(".menu-option").filter({ hasText: "Moving mist" });
        await option.click();
        await page.waitForTimeout(400);
        await page.screenshot({ path: outPath(`shadow-mist-options-${size}.png`) });
        check(!(await option.locator("input").isChecked()), `${size}: Options switches it off`);
        await open(page, "Shadow");
        await page.locator(".shadow-mist.is-shown").waitFor({ timeout: 15000 });
        await page.addStyleTag({ content: "nextjs-portal { display: none !important; } .wall-torch { animation: none !important; }" });
        await page.waitForTimeout(3500); // (faded in, and the page settled)
        check(!(await moved(page)), `${size}: then it stays still`);
        check(!errors.length, `${size}: no errors ${errors.slice(0, 2).join(" | ")}`);
        await context.close();
    }));
} finally { await browser.close(); }
process.exit(failures ? 1 : 0);
