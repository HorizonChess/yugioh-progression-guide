// A phone keyboard (Chrome and Brave on Android: the keyboard shrinks the visible area, the visual
// viewport, not the page). While you type in a text field the page keeps its height (--app-h), so the
// tab bar stays at the bottom, under the keys, instead of riding up above them; the keyboard closed,
// the page is full height again. Without a text field focused, the page still follows the browser's
// own bars. The document's background is dark (no white strip below a shrunk page).
//
// A desktop browser can't open a phone keyboard, so this one is simulated: the visual viewport's
// height is made shorter by the keyboard's height and its resize event fired, as Android does.
//
//   node scripts/drivers/phone-keyboard.mjs        (needs the dev server; any save)
import { BASE, launchBrowser, makeSave, outPath, seedStorage, STORE_KEY } from "./_lib.mjs";

let failures = 0;
const check = (ok, label) => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
    if (!ok) failures++;
};

const H = 844, KEYBOARD = 300, BARS = 56;
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 390, height: H }, isMobile: true, hasTouch: true });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.addInitScript(() => {
    // window.__shrink: how much shorter than the window the visible area is (a keyboard, or the browser's bars).
    const real = Object.getOwnPropertyDescriptor(VisualViewport.prototype, "height").get;
    Object.defineProperty(VisualViewport.prototype, "height", { configurable: true, get() { return window.__shrink ? innerHeight - window.__shrink : real.call(this); } });
});
const shrink = (px) => page.evaluate((px) => { window.__shrink = px; window.visualViewport.dispatchEvent(new Event("resize")); }, px);
const appH = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--app-h").trim());
const tabsBottom = () => page.evaluate(() => Math.round(document.querySelector(".phone-tabs").getBoundingClientRect().bottom));

try {
    const save = makeSave({ currentSetIndex: 0 });
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
    await page.goto(`${BASE}/collection/`, { waitUntil: "networkidle" });
    const search = page.getByRole("textbox", { name: "Search your cards" });
    const open = page.getByRole("button", { name: "Search your cards" });
    await open.waitFor({ timeout: 15000 });
    await page.waitForTimeout(500);
    check((await appH()) === `${H}px` && (await tabsBottom()) === H, `before: the page is full height and the tab bar at the bottom (${await appH()}, bar ends at ${await tabsBottom()})`);

    // The search opens (its field takes the focus) and the keyboard comes up.
    await open.click();
    await search.waitFor({ timeout: 5000 });
    await search.focus();
    await shrink(KEYBOARD);
    await page.waitForTimeout(300);
    await page.screenshot({ path: outPath("phone-keyboard-open.png") });
    check((await appH()) === `${H}px`, `typing: the page keeps its height (${await appH()})`);
    check((await tabsBottom()) === H, `typing: the tab bar stays at the bottom, under the keys (ends at ${await tabsBottom()}, not ${H - KEYBOARD})`);
    await search.fill("dragon");
    await page.waitForTimeout(300);
    check((await appH()) === `${H}px`, `still while typing (${await appH()})`);

    // It closes.
    await shrink(0);
    await search.blur();
    await page.waitForTimeout(600);
    check((await appH()) === `${H}px` && (await tabsBottom()) === H, `closed: full height, tab bar at the bottom (${await appH()})`);

    // Not typing: the browser's own bar showing still shrinks the page, so nothing sits under it.
    await shrink(BARS);
    await page.waitForTimeout(300);
    check((await appH()) === `${H - BARS}px`, `the browser's bars still shrink the page (${await appH()})`);
    await shrink(0);
    await page.waitForTimeout(300);

    // A page shrunk by a keyboard's height (phones whose keyboard shrinks the page): the strip below it
    // is the document's own background, which is dark, not white.
    await shrink(KEYBOARD);
    await page.waitForTimeout(400);
    const below = await page.evaluate((y) => {
        const el = document.elementFromPoint(195, y);
        return { tag: el?.tagName, bg: getComputedStyle(document.documentElement).backgroundColor };
    }, H - 40);
    await page.screenshot({ path: outPath("phone-keyboard-strip.png") });
    check(below.bg === "rgb(7, 5, 10)", `below a shrunk page the strip is dark, not white (${below.tag} there, the document's background ${below.bg})`);
    await shrink(0);
    check(errors.length === 0, `no page errors ${errors.join(" | ")}`);
} catch (e) {
    console.log("FAIL ", e.message);
    failures++;
}
await browser.close();
process.exit(failures ? 1 : 0);
