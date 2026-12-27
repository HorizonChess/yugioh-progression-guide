// The title: Press Start goes straight to the main menu as a guest, even while the server is slow to
// say who's signed in; signing up is a tablet there, which opens the invitation letter.
//
//   node scripts/drivers/title-to-menu.mjs      (with the dev server and the API)
import { BASE, launchBrowser, outPath, seedStorage } from "./_lib.mjs";

const browser = await launchBrowser();
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok) failures++; };
const run = async (size, options) => {
    const page = await browser.newPage(options), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await seedStorage(page, { "ygo-guide": "off" });
    await page.goto(`${BASE}/menu/`, { waitUntil: "networkidle" }); // (the dev server compiles it now, not on the clock)
    await page.route(/\/api\/auth\/me/, async (r) => { await new Promise((ok) => setTimeout(ok, 2500)); await r.continue().catch(() => {}); });
    await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
    const start = page.getByRole("button", { name: "Press Start", exact: true });
    await start.waitFor();
    await page.waitForTimeout(300);
    const t = Date.now();
    await start.click();
    await page.waitForURL(/\/menu\/?$/, { timeout: 15000 });
    check(true, `${size}: Press Start reached the menu in ${Date.now() - t} ms, with the server still thinking`);
    await page.getByRole("button", { name: /^NEW GAME/ }).waitFor({ timeout: 15000 });
    await page.waitForTimeout(700);
    check(await page.locator(".ob-envelope, .ob-letter").count() === 0 && await page.getByRole("button", { name: /^NEW GAME/ }).isVisible(), `${size}: the menu itself, New Game first`);
    const m = await page.evaluate(() => { const last = [...document.querySelectorAll(".menu-items > *")].at(-1).getBoundingClientRect(), foot = document.querySelector(".menu-screen__foot").getBoundingClientRect(); return { last: Math.round(last.bottom), foot: Math.round(foot.top), wide: document.documentElement.scrollWidth - innerWidth }; });
    console.log(`      ${size}: last tablet ends ${m.last}, footer starts ${m.foot}`);
    check(m.wide <= 1, `${size}: nothing sideways`);
    await page.screenshot({ path: outPath(`title-menu-${size}.png`) });
    await page.getByRole("link", { name: /^SIGN UP/ }).click();
    await page.getByRole("button", { name: "Break the seal", exact: true }).waitFor({ timeout: 15000 });
    check(true, `${size}: Sign Up brings the invitation`);
    await page.waitForTimeout(3000);
    await page.getByRole("button", { name: "Play as a guest", exact: true }).click();
    await page.waitForURL(/\/menu\/?$/, { timeout: 15000 });
    await page.getByRole("button", { name: /^NEW GAME/ }).click({ timeout: 15000 });
    await page.locator("form input").first().fill("First Run");
    await page.locator("[data-guide='begin']").click();
    await page.waitForURL(/timeline/, { timeout: 20000 });
    check(true, `${size}: back out as a guest, and into a first run`);
    check(!errors.length, `${size}: no page errors ${errors.join(" | ")}`);
    await page.close();
};
for (const r of await Promise.allSettled([run("desktop", { viewport: { width: 1440, height: 900 } }), run("phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), run("short-phone", { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true })])) if (r.status === "rejected") check(false, r.reason.message.split("\n").slice(0, 3).join(" "));
await browser.close();
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
