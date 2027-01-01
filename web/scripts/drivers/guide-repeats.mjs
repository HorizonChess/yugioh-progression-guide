// Everything Yugi says over a guest's session, as the player sees it: each time a line starts
// typing out (a line can come up again without the store "saying" it twice), with the page and
// the time. The session goes title, menu, new run, road, packs, haul, binder (cards opened and
// closed), deck builder, duels recorded, rewards, Bots Arena and the road again; then the same
// screens in a second visit (a new tab on the same browser). Lines told more than once are listed
// at the end. Needs the dev server.
//
//   APP_BASE=http://localhost:3100 node scripts/drivers/guide-repeats.mjs
import { BASE, launchBrowser, seedStorage } from "./_lib.mjs";

const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const began = Date.now();
const told = [];
let visit = 1;
await context.exposeFunction("__told", (path, text) => {
    const before = told.filter((t) => t.text === text).length;
    told.push({ visit, path, text, at: Date.now() - began });
    console.log(`${String(((Date.now() - began) / 1000).toFixed(1)).padStart(6)}s  v${visit} ${path.padEnd(15)} ${before ? `AGAIN(${before + 1}) ` : ""}${text}`);
});
// A telling: the words start from nothing (typed fewer letters than a moment ago, or a new line).
await context.addInitScript(() => {
    let text = "", typed = 0;
    setInterval(() => {
        const on = document.querySelector(".guide--on .guide__text");
        const now = document.querySelector(".guide--on [role=status]")?.textContent ?? "";
        const n = on ? now.length - (on.querySelector(".guide__rest")?.textContent.length ?? 0) : 0;
        if (now && (now !== text || n < typed) && n < now.length) window.__told(location.pathname, now);
        if (now) [text, typed] = [now, n];
        else typed = 1e9;
    }, 30);
});

let page = await context.newPage();
page.on("pageerror", (e) => console.log("  page error:", e.message));
const wait = (ms) => page.waitForTimeout(ms);
const tablet = () => page.locator(".guide--on .guide__tablet");
const go = (path) => page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
/** Hears him out: reads each line and taps on, until he leaves. */
async function hear(max = 8) {
    await page.waitForSelector(".guide--on", { timeout: 3500 }).catch(() => {});
    for (let n = 0; n < max && (await tablet().count()); n++) {
        await page.waitForFunction(() => !document.querySelector(".guide--on .guide__rest")?.textContent, null, { timeout: 9000 }).catch(() => {});
        await wait(900);
        await tablet().click({ timeout: 1000 }).catch(() => {});
        await wait(500);
    }
}
/** Waits until his line is typed out, without tapping on. */
const read = async () => {
    await page.waitForSelector(".guide--on", { timeout: 4000 }).catch(() => {});
    await page.waitForFunction(() => !document.querySelector(".guide--on .guide__rest")?.textContent, null, { timeout: 9000 }).catch(() => {});
    await wait(900);
};
const nav = async (href) => {
    await page.locator(`.app-bar a[href^='${href}']`).first().click({ timeout: 4000 }).catch(() => go(`${href}/`));
    await page.waitForURL(new RegExp(href), { timeout: 20000 }).catch(() => {});
};
/** Opens and closes the first cards on the collection, one after the other, and the first one again. */
async function lookAtCards(n) {
    const pockets = () => page.evaluate(() => [...document.querySelectorAll("main [data-card-id], .cscroll [data-card-id]")]
        .map((el) => ({ el, b: el.getBoundingClientRect() }))
        .map(({ el, b }) => ({ el, x: b.left + b.width / 2, y: b.top + b.height / 2 }))
        .filter(({ el, x, y }) => el.contains(document.elementFromPoint(x, y)))
        .map(({ el, x, y }) => ({ name: el.getAttribute("aria-label") ?? el.textContent, x, y })));
    const found = (await pockets()).slice(0, n);
    for (const { name, x, y } of [...found, ...found.slice(0, 1)]) {
        console.log(`          (opens ${name}, closes it)`);
        await page.mouse.click(x, y);
        await wait(2000);
        await page.keyboard.press("Escape");
        await wait(1500);
    }
}
const record = async (won) => {
    await go("/record-match/");
    await wait(1500);
    console.log(`          (records a ${won ? "win" : "loss"})`);
    await page.getByRole("button", { name: won ? "Record a victory" : "Record a defeat" }).click({ timeout: 8000 });
    await page.getByRole("button", { name: won ? "I won" : "I lost" }).click({ timeout: 8000 });
};

await seedStorage(page, { "ygo-pack-sound": "off", "ygo-guide": "on" });
await go("/");
await wait(1500);
await go("/menu/");
await hear();
await page.getByRole("button", { name: /^NEW GAME/ }).click();
await hear();
await page.locator("[data-guide='begin']").click();
await page.waitForURL(/timeline/, { timeout: 30000 });
await hear();
await page.locator("a.cartouche-btn[href^='/packs']").first().click();
await page.waitForURL(/packs/, { timeout: 30000 });
// The packs are opened while he's still on the box.
await read();
await page.getByRole("button", { name: /^open/i }).first().click();
await wait(4500);
const box = await page.locator(".ps-pack").boundingBox().catch(() => null);
if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
await wait(2500);
await page.getByRole("button", { name: "Flip All" }).click({ timeout: 8000 }).catch(() => console.log("  (no Flip All)"));
await wait(3000);
await page.getByRole("button", { name: "Next Pack" }).click({ timeout: 8000 }).catch(() => console.log("  (no Next Pack)"));
await wait(2500);
await page.getByRole("button", { name: "Open All" }).click({ force: true, timeout: 5000 }).catch(() => console.log("  (no Open All)"));
await hear();
await page.getByRole("button", { name: "Done & Save" }).click({ timeout: 8000 });
await page.waitForURL(/collection/, { timeout: 30000 });
await read();
await lookAtCards(4);
await hear();
await nav("/timeline");
await hear();
await nav("/collection");
await hear();
await nav("/deck-builder");
await hear();
for (const won of [false, false, true, true]) {
    await record(won);
    await read();
    await nav("/rewards"); // he's still on the result
    await hear();
}
await go("/bots-arena/");
await hear();
for (const who of ["Joey Wheeler", "Mai Valentine", "Joey Wheeler"]) {
    await page.getByRole("radio", { name: who, exact: true }).click({ timeout: 8000 }).catch(() => console.log("  (no roster)"));
    await wait(1500);
}
await nav("/timeline"); // he's still on Joey
await hear();
await go("/packs/?set=0&list=1");
await hear();
await go("/menu/");
await hear();

console.log("\n-- second visit --");
visit = 2;
await page.close();
page = await context.newPage();
await go("/menu/");
await hear();
await nav("/timeline");
await hear();
await nav("/collection");
await wait(2500);
await lookAtCards(4);
await go("/bots-arena/");
await hear();
await page.getByRole("radio", { name: "Joey Wheeler", exact: true }).click({ timeout: 8000 }).catch(() => {});
await hear();

const counts = new Map();
for (const t of told) counts.set(t.text, [...(counts.get(t.text) ?? []), `v${t.visit} ${t.path}`]);
const again = [...counts].filter(([, where]) => where.length > 1);
console.log(`\n${told.length} tellings of ${counts.size} lines; ${again.length} told more than once:`);
for (const [text, where] of again) console.log(`  x${where.length} "${text}"\n      ${where.join(", ")}`);
await browser.close();
