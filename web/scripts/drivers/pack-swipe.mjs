// Phones: in an opened pack a finger turns the ring of cards, and in a card's close-up it moves on to the next card that's face up.
//   API_BASE=http://localhost:4000 APP_BASE=http://localhost:3000 node scripts/drivers/pack-swipe.mjs      (from web/)
import { BASE, launchBrowser, outPath } from "./_lib.mjs";

const API = process.env.API_BASE || "http://localhost:4100", NAME = `Sw${Date.now().toString(36).slice(-6)}`;
let failures = 0;
const check = (ok, label) => (console.log(`${ok ? "PASS" : "FAIL"}  ${label}`), ok || failures++);
const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
const page = await context.newPage(), cdp = await context.newCDPSession(page), problems = [];
page.on("pageerror", (e) => problems.push(e.message));
/** A real finger: touch events, which the browser turns into pointer events (or takes for itself). */
async function finger(x0, y0, x1, y1, steps = 12) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y: y0 }] });
    for (let i = 1; i <= steps; i++) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x0 + ((x1 - x0) * i) / steps, y: y0 + ((y1 - y0) * i) / steps }] });
        await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
const frontCard = () => page.evaluate(() => { const c = [...document.querySelectorAll(".ps-stage .ps-card")]; return c.indexOf(c.reduce((a, b) => (+b.style.zIndex > +a.style.zIndex ? b : a))); });
const position = () => page.evaluate(() => document.querySelector(".closeup__card img:last-of-type")?.getAttribute("src") ?? null);
try {
    await context.request.post(`${API}/api/auth/signup`, { headers: { origin: BASE }, data: { email: `${NAME.toLowerCase()}@example.com`, password: "heart of the cards", duelistName: NAME } });
    const me = await (await context.request.get(`${API}/api/auth/me`)).json();
    const made = await (await context.request.post(`${API}/api/series`, { headers: { origin: BASE }, data: { name: "Swipe Run", mode: "solo", startSetIndex: 0, packsPerSet: 12 } })).json();
    await page.goto(`${BASE}/favicon.ico`);
    await page.evaluate(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("ygo-guide", "off"); }, [`activeSeriesId:${me.user?.id ?? me.id}`, made.id ?? made.series?.id]);
    await page.goto(`${BASE}/packs/`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Open 12 Packs" }).click();
    const pk = page.locator(".ps-pack");
    await pk.waitFor();
    await page.waitForTimeout(900);
    const b = await pk.boundingBox();
    await finger(b.x + 6, b.y + b.height * 0.06, b.x + b.width - 6, b.y + b.height * 0.06);
    await page.waitForFunction(() => [...document.querySelectorAll(".ps-btn")].some((x) => x.textContent === "Flip All" && !x.disabled), null, { timeout: 15000 });
    const at = await frontCard();
    await finger(290, 300, 110, 300);
    await page.waitForTimeout(1300);
    const after = await frontCard();
    check(after !== at, `a finger turns the ring (card ${at} to ${after})`);
    await page.getByRole("button", { name: "Flip All" }).click();
    await page.getByRole("button", { name: "Next Pack" }).waitFor({ timeout: 30000 });
    await page.waitForTimeout(1500);
    const s = await page.locator(".ps-stage").boundingBox();
    await page.touchscreen.tap(195, s.y + s.height * 0.44);
    await page.locator(".closeup__card").waitFor();
    await page.waitForTimeout(700);
    const first = await position(), ring = await frontCard(), dir = ring === 0 ? 1 : -1;
    await page.screenshot({ path: outPath("pack-swipe-1.png") });
    await finger(dir > 0 ? 300 : 90, 300, dir > 0 ? 90 : 300, 305);
    await page.waitForTimeout(900);
    const second = await position(), ring2 = await frontCard();
    check(!!second && second !== first, "in the close-up a finger moves on to another card");
    check(ring2 === ring + dir, `the ring behind it follows (card ${ring} to ${ring2})`);
    await page.screenshot({ path: outPath("pack-swipe-2.png") });
    await finger(195, 250, 200, 560);
    await page.waitForTimeout(900);
    check((await page.locator(".closeup__card").count()) === 0, "a pull down still closes it");
    check(!problems.length, `no page errors ${problems.join(" | ")}`);
} catch (e) { await page.screenshot({ path: outPath("pack-swipe-fail.png") }); check(false, String(e).slice(0, 400)); }
await browser.close();
console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);
