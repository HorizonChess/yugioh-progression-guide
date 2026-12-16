// The loading mark (components/ui/Loader.tsx): frames of one shuffle, desktop and phone, stacked
// into a strip per size in out/. The Bots Arena stays on it while the set list is held back. Needs the dev server.
//
//   APP_BASE=http://localhost:3107 node scripts/drivers/loader.mjs
import sharp from "sharp";
import { BASE, launchBrowser, makeSave, outPath, seedStorage, STORE_KEY } from "./_lib.mjs";

const browser = await launchBrowser();
let failures = 0;
for (const [name, viewport] of [["desk", { width: 1280, height: 720 }], ["phone", { width: 390, height: 844 }]]) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [makeSave({ currentSetIndex: 0 })], activeSaveId: "test-save" }), "ygo-guide": "off" });
    // The set list never arrives: the arena keeps waiting.
    await page.route(/cardsets|cards\/sets/, () => {});
    await page.goto(`${BASE}/bots-arena/`, { waitUntil: "domcontentloaded" });
    await page.locator(".loader__card").first().waitFor({ timeout: 30000 });
    await page.waitForTimeout(1200);
    const box = await page.locator(".loader").boundingBox();
    const clip = { x: Math.max(0, box.x - 30), y: box.y - 40, width: Math.min(viewport.width, box.width + 60), height: box.height + 70 };
    // Six moments of the 2.2 s loop, each frozen where it is.
    const frames = [];
    for (const at of [0.1, 0.55, 0.8, 1.1, 1.35, 2.0]) {
        await page.evaluate((t) => document.getAnimations().filter((a) => a.animationName?.startsWith("loader-")).forEach((a) => { a.pause(); a.currentTime = t * 1000 + 4400 + (a.effect.getTiming().delay || 0) * 0; }), at);
        frames.push(await page.screenshot({ clip }));
    }
    const { width, height } = await sharp(frames[0]).metadata();
    await sharp({ create: { width: width * frames.length, height, channels: 3, background: "#000" } })
        .composite(frames.map((input, i) => ({ input, left: i * width, top: 0 }))).png().toFile(outPath(`loader-${name}.png`));
    const ok = box.height > 60 && box.width <= viewport.width;
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}: the deck is on screen and fits it`);
    if (!ok) failures++;
    await page.close();
}
await browser.close();
process.exit(failures ? 1 : 0);
