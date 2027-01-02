// Done & Save with a slow server: the button says so at once, a second press does nothing, and the binder opens with the cards.
//   API_BASE=... APP_BASE=... node scripts/drivers/save-haul.mjs        (from web/)
import { BASE, launchBrowser, outPath } from "./_lib.mjs";
import { signUp } from "./_rival.mjs";

let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok) failures++; };
const browser = await launchBrowser();
try {
    const you = await signUp(browser, `Tea${Date.now().toString(36).slice(-6)}`, { width: 1280, height: 800 });
    const made = await you.api("POST", "/api/series", { name: "Save", mode: "solo", startSetIndex: 0, packsPerSet: 10, rival: "yami_yugi" }), id = made.series.id;
    await you.api("POST", `/api/series/${id}/packs/open`, {});
    const page = await you.context.newPage(), me = await you.api("GET", "/api/auth/me");
    await page.goto(`${BASE}/favicon.ico`);
    await page.evaluate(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("ygo-guide", "off"); }, [`activeSeriesId:${(me.user ?? me).id}`, id]);
    let saves = 0, saved = false;
    await page.route(`**/api/series/${id}**`, async (route) => {
        const save = route.request().url().endsWith("/save");
        if (save) { saves++; saved = true; }
        // The slow part was the run asked for again, after the save.
        else if (saved) await new Promise((done) => setTimeout(done, 3000));
        await route.continue();
    });
    await page.goto(`${BASE}/packs/`);
    const all = page.getByRole("button", { name: "Open All" }).first(), dock = page.locator(".haul__dock"), button = dock.locator("button").first();
    await all.or(button).first().waitFor({ timeout: 45000 });
    if (!(await button.count())) await all.click();
    await button.waitFor({ timeout: 20000 });
    check((await button.textContent()).trim() === "Done & Save", "the haul offers Done & Save");
    await button.click();
    await page.waitForTimeout(150);
    check(/Saving/.test(await button.textContent()) && (await button.isDisabled()), "pressed: it says Saving… and can't be pressed again");
    await button.click({ force: true, timeout: 800 }).catch(() => {});
    await page.screenshot({ path: outPath("save-haul.png") });
    await page.waitForURL(/collection/, { timeout: 20000 });
    check(saves === 1, `saved once (${saves})`);
    check(!(await page.getByText(/already saved/i).count()), "no complaint about a second save");
} catch (e) {
    check(false, String(e).slice(0, 300));
} finally {
    await browser.close();
}
console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);
