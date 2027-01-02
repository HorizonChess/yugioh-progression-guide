// Small things that once went wrong around a run, each on a phone and a desktop:
//  - reward packs closed half-way can be opened again from the rewards page;
//  - with the server out of reach a signed-in player isn't shown as a guest, and is back once it answers;
//  - a run whose rival left offers an invite link to the one who stayed, and a new rival can take the seat;
//  - a notice is heard once, and a long rival's name fits the top bar.
//
//   APP_BASE=http://localhost:3000 API_BASE=http://localhost:4000 node scripts/drivers/loose-ends.mjs

import { BASE, launchBrowser, launchSeeded, outPath, reward } from "./_lib.mjs";
import { signUp as join } from "./_rival.mjs";

let failures = 0;
const check = (ok, label) => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); };
const SIZES = { phone: { width: 390, height: 844 }, desktop: { width: 1440, height: 900 } };
/** A signed-up player, with a page open. */
const signUp = async (...args) => { const you = await join(...args); you.page = await you.context.newPage(); return you; };
const name = (n) => `${n}${Date.now().toString(36).slice(-6)}`;

async function rewards() {
    const { browser, page } = await launchSeeded({ id: "test-save", name: "Tester", currentSetIndex: 30, collection: [], savedDecks: [], bannedCardIds: [], rewards: [reward({ prizeId: "pity-packs", wonFromSetIndex: 5 })] });
    await page.getByRole("button", { name: "Open 3 Packs" }).first().click();
    await page.locator(".pack-grid, .rite").first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(1500);
    await page.keyboard.press("Escape");
    if (await page.locator(".rite").count()) await page.locator(".rite").getByRole("button", { name: /close|leave|not now/i }).first().click();
    const back = page.locator(".rw-unfinished");
    await back.waitFor({ timeout: 8000 }).catch(() => undefined);
    await page.screenshot({ path: outPath("loose-rewards.png") });
    check(await back.isVisible(), "reward packs closed half-way are offered again");
    await back.click().catch(() => undefined);
    check(await page.locator(".rite").first().waitFor({ timeout: 8000 }).then(() => true, () => false), "and open again");
    await browser.close();
}

async function offline(browser) {
    await Promise.all(Object.entries(SIZES).map(async ([size, viewport]) => {
        const you = await signUp(browser, name(size === "phone" ? "Pho" : "Des"), viewport), { page } = you;
        await you.api("POST", "/api/series", { name: "Mine", mode: "solo", startSetIndex: 0, packsPerSet: 10, rival: "pegasus" });
        await page.goto(`${BASE}/menu/`);
        await page.waitForTimeout(1500);
        let down = true;
        await page.route("**/api/**", (r) => (down ? r.abort() : r.continue()));
        await page.goto(`${BASE}/menu/`);
        const note = page.locator(".offline-note");
        check(await note.waitFor({ timeout: 10000 }).then(() => true, () => false), `${size}: it says the server can't be reached`);
        check(!/\bguest\b/i.test(await page.locator("body").innerText()), `${size}: and doesn't call them a guest`);
        await page.screenshot({ path: outPath(`loose-offline-${size}.png`) });
        down = false;
        await note.waitFor({ state: "detached", timeout: 12000 }).catch(() => undefined);
        check(!(await note.count()), `${size}: once it answers the note goes`);
        // the top bar, with the longest name a bot rival has
        const { series } = await you.api("GET", "/api/series"), me = await you.api("GET", "/api/auth/me");
        await page.evaluate(([k, v]) => localStorage.setItem(k, v), [`activeSeriesId:${(me.user ?? me).id}`, series[0].id]);
        await page.goto(`${BASE}/collection/`);
        const sub = page.locator(".phone-bar__sub:visible, .app-bar__sub:visible").filter({ hasText: "vs" });
        await sub.waitFor({ timeout: 15000 });
        check(await sub.evaluate((e) => e.scrollWidth <= e.clientWidth), `${size}: "${await sub.innerText()}" fits the top bar`);
        await you.context.close();
    }));
}

async function rivalLeft(browser) {
    const [owner, stays, next] = await Promise.all([signUp(browser, name("Own"), SIZES.desktop), signUp(browser, name("Stay"), SIZES.phone), signUp(browser, name("Next"), SIZES.desktop)]);
    const { series: { id } } = await owner.api("POST", "/api/series", { name: "Battle City", mode: "duo", startSetIndex: 0, packsPerSet: 10 });
    const { code } = await owner.api("POST", `/api/series/${id}/invites`, {});
    await stays.api("POST", "/api/invites/accept", { code });
    // (each start of an oscillator chord is counted by the moment that plays it)
    await stays.page.addInitScript(() => {
        const make = AudioContext.prototype.createOscillator;
        window.__tones = 0;
        AudioContext.prototype.createOscillator = function () { window.__tones++; return make.call(this); };
    });
    await stays.page.goto(`${BASE}/menu/`);
    await stays.page.waitForTimeout(2500);
    await stays.page.mouse.click(5, 400);
    await stays.page.waitForTimeout(600);
    const before = await stays.page.evaluate(() => window.__tones);
    await owner.api("DELETE", `/api/series/${id}`);
    await stays.page.waitForTimeout(2000);
    console.log(`      tones for one notice: ${(await stays.page.evaluate(() => window.__tones)) - before}`);
    await stays.page.goto(`${BASE}/menu/`);
    const open = stays.page.getByRole("button", { name: /^LOAD GAME/i }).first();
    await open.click({ timeout: 10000 }).catch(() => undefined);
    await stays.page.getByRole("button", { name: "Manage Battle City" }).click({ timeout: 10000 }).catch(() => undefined);
    const link = stays.page.getByRole("button", { name: "Copy invite link" });
    check(await link.waitFor({ timeout: 5000 }).then(() => true, () => false), "the one who stayed is offered an invite link");
    await link.click().catch(() => undefined);
    const field = stays.page.getByLabel("Invite link");
    await field.waitFor({ timeout: 8000 }).catch(() => undefined);
    await stays.page.screenshot({ path: outPath("loose-left.png") });
    const url = await field.inputValue().catch(() => null);
    check(!!url, "and gets one");
    if (url) {
        await next.page.goto(url.replace(/^https?:\/\/[^/]+/, BASE));
        await next.page.getByRole("button", { name: "Accept the Duel" }).click({ timeout: 15000 });
        await next.page.waitForURL("**/timeline/**", { timeout: 15000 }).catch(() => undefined);
        const now = (await stays.api("GET", `/api/series/${id}`)).series;
        check(now.status === "active" && now.members.length === 2, "another duelist takes the seat, and the run goes on");
    }
}

const browser = await launchBrowser();
try {
    // (one shared browser for the last two, with its own for the first)
    for (const run of [rewards(), offline(browser), rivalLeft(browser)].map((r) => r.catch((e) => e))) await run.then((e) => { if (e) throw e; }).catch((e) => check(false, e.message.split("\n")[0]));
} finally {
    await browser.close();
}
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exitCode = failures ? 1 : 0;
