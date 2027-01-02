// A shadow match's mist is on the wall of every screen of its run, and on none outside it. Pictures: out/shadow-run-<phone|desktop>.png
//   PW_CHANNEL=chrome API_BASE=... APP_BASE=... node scripts/drivers/shadow-run.mjs        (from web/)
import sharp from "sharp";
import { BASE, launchBrowser, outPath } from "./_lib.mjs";
import { signUp } from "./_rival.mjs";

let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok) failures++; };
const browser = await launchBrowser();
try {
    const you = await signUp(browser, `Mai${Date.now().toString(36).slice(-6)}`);
    const { series: { id } } = await you.api("POST", "/api/series", { name: "Shadow", mode: "solo", startSetIndex: 4, packsPerSet: 10, rival: "yami_yugi", shadow: true });
    const { session } = await you.api("POST", `/api/series/${id}/packs/open`, {});
    await you.api("POST", `/api/series/${id}/packs/${session.id}/save`);
    const me = await you.api("GET", "/api/auth/me"), storageState = await you.context.storageState();
    await Promise.all([["phone", 412, 810], ["desktop", 1440, 900]].map(async ([size, width, height]) => {
        const context = await browser.newContext({ storageState, viewport: { width, height }, isMobile: size === "phone", hasTouch: size === "phone" }), page = await context.newPage(), shots = [], errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await page.addInitScript(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("ygo-guide", "off"); }, [`activeSeriesId:${(me.user ?? me).id}`, id]);
        for (const [path, there] of [["timeline", true], ["collection", true], ["deck-builder", true], ["packs", true], ["record-match", true], ["rewards", true], ["menu", false], ["bots-arena", false]]) {
            await page.goto(`${BASE}/${path}/`, { waitUntil: "domcontentloaded" });
            if (there) await page.locator(".shadow-mist.is-shown").waitFor({ timeout: 40000 }).catch(() => {});
            await page.waitForTimeout(2500);
            check(!!(await page.locator(".shadow-mist.is-shown").count()) === there, `${size}: ${there ? "on" : "not on"} /${path}`);
            shots.push(await sharp(await page.screenshot()).resize(size === "phone" ? 300 : 640).toBuffer());
        }
        const w = size === "phone" ? 300 : 640, h = size === "phone" ? 590 : 400;
        await sharp({ create: { width: w * 4, height: h * 2, channels: 3, background: "#000" } }).composite(shots.map((input, i) => ({ input, left: (i % 4) * w, top: Math.floor(i / 4) * h }))).png().toFile(outPath(`shadow-run-${size}.png`));
        check(!errors.length, `${size}: no errors ${errors.slice(0, 2).join(" | ")}`);
    }));
} catch (e) { check(false, String(e).slice(0, 300)); } finally { await browser.close(); }
console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);
