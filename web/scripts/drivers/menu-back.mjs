// The way back from the menu's screens (Options, New Game, Load Game, Sign In): the button beside the title stays in
// reach while the screen scrolls, and the browser's (or a phone's) own Back does the same.
//
//   NEXT_PUBLIC_API_URL=http://localhost:4100 npm run dev -w web
//   node web/scripts/drivers/menu-back.mjs

import { BASE, launchBrowser, outPath } from "./_lib.mjs";

let failures = 0;
const check = (ok, label) => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
    if (!ok) failures++;
};
const browser = await launchBrowser();
await Promise.all([["phone", { width: 412, height: 800 }], ["short", { width: 360, height: 560 }], ["desktop", { width: 1440, height: 900 }]].map(async ([tag, viewport]) => {
    const page = await browser.newPage({ viewport }), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem("ygo-guide", "off"));
    await page.goto(`${BASE}/menu/`, { waitUntil: "networkidle" });
    const item = (name) => page.getByRole("button", { name: new RegExp(`^${name}`) });
    const back = page.getByRole("button", { name: "Back to the menu" }), onMenu = () => item("OPTIONS").waitFor({ timeout: 6000 }).then(() => true, () => false);
    for (const [name, title] of [["OPTIONS", "Options"], ["NEW GAME", "New run"], ["SIGN IN", "Sign In"]]) {
        await item(name).click();
        await page.getByRole("heading", { name: title }).waitFor({ timeout: 6000 });
        await page.waitForTimeout(500);
        await page.screenshot({ path: outPath(`menu-back-${title.replace(" ", "-")}-${tag}.png`) });
        await page.locator(".menu-screen__body").evaluate((el) => el.scrollTo(0, 9999));
        await page.waitForTimeout(200);
        await page.screenshot({ path: outPath(`menu-back-${title.replace(" ", "-")}-${tag}-scrolled.png`) });
        // At the very top once its panel has scrolled that far, and never above the panel before.
        const pinned = () => page.evaluate(() => {
            const at = (s) => document.querySelector(s).getBoundingClientRect().top;
            return Math.abs(at(".menu-head") - Math.max(at(".menu-form"), at(".menu-screen__body"))) < 1.5;
        });
        const box = await back.boundingBox();
        check(box && box.width >= 44 && box.height >= 44 && box.y >= 0 && box.y < viewport.height - 44 && (await pinned()), `${tag}, ${title}: the way back is in reach at the bottom`);
        await back.click();
        check(await onMenu(), `${tag}, ${title}: it leads back to the menu`);
        await item(name).click();
        await page.getByRole("heading", { name: title }).waitFor({ timeout: 6000 });
        await page.evaluate(() => history.back());
        check((await onMenu()) && new URL(page.url()).pathname === "/menu/", `${tag}, ${title}: so does the browser's Back`);
    }
    // With a run: Load Game, and a new run from there, whose way back is one step at a time.
    await item("NEW GAME").click();
    await item("Begin").click();
    await page.waitForURL(/\/timeline\/?$/, { timeout: 15000 });
    await page.goto(`${BASE}/menu/`, { waitUntil: "networkidle" });
    await item("LOAD GAME").click();
    const runs = page.getByRole("heading", { name: "Load Game" });
    await runs.waitFor({ timeout: 6000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: outPath(`menu-back-Load-Game-${tag}.png`) });
    await page.getByRole("button", { name: "+ New Game" }).click();
    await page.getByRole("button", { name: "Back to load game" }).click();
    await runs.waitFor({ timeout: 6000 });
    await back.click();
    check(await onMenu(), `${tag}, Load Game: a new run steps back to it, then to the menu`);
    // A screen opens at its full size: slid and faded in, its words never laid out twice.
    for (const [name, title] of [["OPTIONS", "Options"], ["SIGN IN", "Sign In"], ["LOAD GAME", "Load Game"]]) {
        const seen = await page.evaluate(async (label) => {
            const sizes = new Set(), yugi = [];
            [...document.querySelectorAll(".menu-items button")].find((b) => b.textContent.startsWith(label)).click();
            for (const t0 = performance.now(); performance.now() - t0 < 700; ) {
                await new Promise((r) => requestAnimationFrame(r));
                const form = document.querySelector(".menu-form");
                if (!form) continue;
                sizes.add([form, ...form.querySelectorAll("h2, small, label, button")].map((e) => `${e.offsetWidth}x${e.offsetHeight}`).join());
                yugi.push(document.querySelector(".menu-yugi").getBoundingClientRect().width);
            }
            const steps = yugi.slice(1).map((w, i) => Math.abs(w - yugi[i]));
            return { layouts: sizes.size, ...(sizes.size > 1 ? { sizes: [...sizes] } : {}), moved: Math.round(Math.abs(yugi[0] - yugi.at(-1))), jump: Math.round(Math.max(0, ...steps)), frames: yugi.length };
        }, name);
        check(seen.layouts === 1, `${tag}, ${title}: opens laid out once ${JSON.stringify(seen)}`);
        await back.click();
        await onMenu();
        await page.waitForTimeout(400);
    }
    check(errors.length === 0, `${tag}: no page errors ${errors.join(" | ")}`);
}));
await browser.close();
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
