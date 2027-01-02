// New Game's choices: their titles alone, what each means behind its "i" (pointed at, or tapped on a phone), and Yugi's hunch about a
// shadow match's rival.   APP_BASE=... API_BASE=... node web/scripts/drivers/new-run-info.mjs
import { BASE, launchBrowser, outPath } from "./_lib.mjs";
import { signUp } from "./_rival.mjs";

let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok) failures++; };
const browser = await launchBrowser();
for (const [w, h] of [[360, 740], [1440, 900]]) {
    const { context } = await signUp(browser, `Info${w}${Date.now().toString(36).slice(-4)}`, { width: w, height: h });
    const page = await context.newPage(), button = (name) => page.getByRole("button", { name }), tips = page.locator(".setup__tip");
    const shown = () => tips.evaluateAll((all) => all.filter((t) => getComputedStyle(t).visibility === "visible").map((t) => { const b = t.getBoundingClientRect(); return { text: t.textContent, in: b.left >= 0 && b.right <= innerWidth && b.top >= 0 }; }));
    await page.goto(`${BASE}/menu/`);
    await button(/new game/i).first().click();
    await button(/^Bot rival$/).click();
    await page.waitForTimeout(600);
    check((await shown()).length === 0, `${w}: no description shows by itself`);
    const all = await page.locator(".setup__info").count();
    for (let i = 0; i < all; i++) {
        const info = page.locator(".setup__info").nth(i);
        await info.scrollIntoViewIfNeeded();
        if (w < 768) await info.click(); else await info.hover();
        await page.waitForTimeout(250);
        const now = await shown();
        check(now.length === 1 && now[0].in, `${w}: "${now[0]?.text}" opens alone, on the screen`);
    }
    await page.screenshot({ path: outPath(`new-run-info-${w}.png`) });
    await page.mouse.click(5, 5);
    await page.mouse.move(2, 2);
    await page.waitForTimeout(250);
    check((await shown()).length === 0, `${w}: and closes again`);
    // (Yugi is off in the drivers' accounts: on from here, his welcome up as on a first visit.)
    await context.addInitScript(() => localStorage.setItem("ygo-guide", "on"));
    await page.reload();
    await button(/new game/i).first().click();
    await button(/^Bot rival$/).click();
    await page.waitForTimeout(1500);
    const strengths = () => page.locator(".setup__rival small").allTextContents();
    check((await strengths()).join() === "Hard,Normal,Hard,Hard", `${w}: a fair match says each one's level: ${await strengths()}`);
    await button(/^Shadow match$/).click();
    check((await strengths()).every((t) => /^\d{4}$/.test(t)), `${w}: a shadow match, their ratings: ${await strengths()}`);
    await page.waitForTimeout(4200);
    await page.screenshot({ path: outPath(`new-run-hunch-${w}.png`) });
    check(await page.locator(".guide--on", { hasText: /Joey in a shadow match/ }).first().isVisible(), `${w}: Yugi has a hunch about Joey`);
    await context.close();
}
await browser.close();
process.exit(failures ? 1 : 0);
