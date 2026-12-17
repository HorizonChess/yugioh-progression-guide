// Yugi on a card that waits for one from a later set: at Cybernetic Revolution, Dragon's Mirror's
// line says Lord of D. arrives in Retro Pack. The set's name is underlined, and a tap on it opens
// that set's card list. Desktop and phone. Needs the dev server.
//
//   node scripts/drivers/guide-arrival.mjs
import { BASE, STORE_KEY, launchBrowser, makeSave, outPath, seedStorage } from "./_lib.mjs";

const SIZES = {
    desktop: { viewport: { width: 1440, height: 900 } },
    phone: { viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true },
};
const CRV = 18, RP01 = 34;
const browser = await launchBrowser();
let failures = 0;
const check = (ok, what) => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
    if (!ok) failures++;
};
for (const [size, options] of Object.entries(SIZES)) {
    const page = await browser.newPage(options);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const save = makeSave({ currentSetIndex: CRV });
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "on", "ygo-guide-welcomed": "all" });
    // `?list=1` opens the card list itself.
    await page.goto(`${BASE}/packs/?set=${CRV}&list=1`, { waitUntil: "networkidle" });
    const mirror = page.locator(`[aria-label="Dragon's Mirror"], img[alt="Dragon's Mirror"]`).first();
    await mirror.waitFor({ timeout: 30000 });
    check(true, `${size}: ?list=1 opens the set's card list`);
    await mirror.scrollIntoViewIfNeeded();
    await mirror.dispatchEvent("click");
    const link = page.locator(".guide--on .guide__link");
    await link.waitFor({ timeout: 20000 });
    // Typed out: the whole name is there.
    await page.waitForFunction(() => document.querySelector(".guide--on .guide__rest")?.textContent === "", null, { timeout: 15000 });
    const said = await page.locator(".guide--on .sr-only").textContent();
    const style = await link.evaluate((el) => ({ text: el.textContent, line: getComputedStyle(el).textDecorationLine, cursor: getComputedStyle(el).cursor }));
    check(/Lord of D\., who arrives in Retro Pack/.test(said ?? ""), `${size}: he says when the card comes ("${said}")`);
    check(style.text === "Retro Pack" && style.line.includes("underline") && style.cursor === "pointer", `${size}: the set's name is underlined and clickable`);
    await page.screenshot({ path: outPath(`guide-arrival-${size}.png`) });
    await link.dispatchEvent("click");
    await page.waitForURL((url) => url.searchParams.get("set") === String(RP01) && url.searchParams.get("list") === "1", { timeout: 15000 }).catch(() => undefined);
    check(new URL(page.url()).searchParams.get("set") === String(RP01), `${size}: a tap on it goes to that set (${page.url().replace(BASE, "")})`);
    const lord = page.locator(`[aria-label="Lord of D."], img[alt="Lord of D."]`).first();
    await lord.waitFor({ timeout: 30000 }).catch(() => undefined);
    check((await lord.count()) > 0, `${size}: and its card list is open, Lord of D. in it`);
    await page.screenshot({ path: outPath(`guide-arrival-${size}-list.png`) });
    check(!errors.filter((e) => !/import statement/.test(e)).length, `${size}: no page errors${errors.length ? ` (${errors[0]})` : ""}`);
    await page.close();
}
await browser.close();
process.exit(failures ? 1 : 0);
