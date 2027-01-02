// The campaign's pack on its way to the pack screen, filmed frame by frame: how long two of it are in sight at once.
// A strip of pictures: out/pack-flight-film-<name>.png. Works on the live site too (a guest's run, kept in the browser only).
//
//   node scripts/drivers/pack-flight-film.mjs      (APP_BASE: the site; SLOW=1: a phone's processor and connection;
//   COLD=1: tapped as soon as the road shows, as in a run just begun)
import { BASE, STORE_KEY, launchBrowser, makeSave, outPath, seedStorage } from "./_lib.mjs";

const SLOW = process.env.SLOW === "1", COLD = process.env.COLD === "1", NAME = process.env.NAME || "local";
const SIZES = { phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, desktop: { viewport: { width: 1440, height: 900 } } };
const browser = await launchBrowser();
let failed = 0;
for (const [size, options] of Object.entries(SIZES)) for (const way of ["pack", "button"]) {
    const context = await browser.newContext(options), page = await context.newPage();
    const save = makeSave({ currentSetIndex: 0 });
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
    if (process.env.WARM !== "0" && BASE.includes("localhost")) await page.goto(`${BASE}/packs/?set=0`, { waitUntil: "networkidle" }); // (the dev server compiles it now)
    const throttle = async () => {
        if (!SLOW) return;
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
        await cdp.send("Network.enable");
        await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 500_000, uploadThroughput: 100_000 });
    };
    const cdp = await context.newCDPSession(page);
    if (COLD) await throttle();
    await page.goto(`${BASE}/timeline/`, { waitUntil: COLD ? "commit" : "networkidle" });
    await page.locator("#set-0").first().waitFor({ timeout: 60000 });
    if (COLD) await page.waitForFunction(() => { const i = document.querySelector("#set-0 img"); return i?.complete && i.naturalWidth > 0; }, null, { timeout: 60000 });
    else { await page.waitForTimeout(1200); await throttle(); }
    const asked = [];
    page.on("request", (r) => { if (/packs/.test(r.url()) && r.resourceType() !== "image") asked.push(`${r.resourceType()} ${new URL(r.url()).pathname}`); });
    await page.evaluate(() => {
        window.__film = [];
        document.addEventListener("click", () => {
            const t0 = performance.now(), box = (e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round); };
            const seen = (sel) => {
                const e = document.querySelector(sel);
                if (!e) return null;
                let o = 1;
                for (let p = e; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.visibility === "hidden" && p === e) return null; o *= Number(s.opacity); }
                return o > 0.05 ? { o: Math.round(o * 100) / 100, box: box(e) } : null;
            };
            const tick = () => {
                const t = Math.round(performance.now() - t0);
                window.__film.push({ t, road: seen("#set-0 img"), copy: seen("[data-pack-flight]"), store: seen(".store__pack"), path: location.pathname });
                if (t < 5000) requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        }, { capture: true, once: true });
    });
    const shots = [];
    cdp.on("Page.screencastFrame", (f) => { shots.push({ at: f.metadata.timestamp, data: f.data }); void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => undefined); });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 60, everyNthFrame: 2 });
    const from = Date.now() / 1000;
    const target = way === "pack" ? page.locator("#set-0 .timeline-node__art, a#set-0").first() : page.getByRole("link", { name: "Open Packs" }).first();
    await target.click();
    await page.waitForTimeout(SLOW ? 4500 : 2500);
    await cdp.send("Page.stopScreencast");
    const film = await page.evaluate(() => window.__film).catch(() => []);
    const twice = film.filter((f) => (f.road ? 1 : 0) + (f.copy ? 1 : 0) + (f.store ? 1 : 0) > 1);
    const roadGone = film.find((f) => !f.road)?.t, storeIn = film.find((f) => f.store)?.t, landed = film.filter((f) => f.copy).at(-1)?.t, apart = film.filter((f) => f.road && f.copy && Math.hypot(f.road.box[0] - f.copy.box[0], f.road.box[1] - f.copy.box[1]) > 12);
    const ok = apart.length === 0;
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${NAME}${SLOW ? " slow" : ""}${COLD ? " cold" : ""} ${size}, ${way}: ${film.length ? `original and copy both in sight, apart, for ${apart.length ? apart.at(-1).t - apart[0].t : 0} ms; road gone at ${roadGone}, store's pack at ${storeIn}, copy off at ${landed}; any two at once ${twice.length} frames` : "THE PAGE RELOADED"}; asked: ${[...new Set(asked)].join(", ") || "nothing"}`);
    const use = shots.filter((s) => s.at > from - 0.05), pick = use.filter((_, i) => i % Math.max(1, Math.floor(use.length / 12)) === 0).slice(0, 12), sheet = await context.newPage();
    await sheet.setViewportSize({ width: 1500, height: 900 });
    await sheet.setContent(`<body style="margin:0;background:#222;display:grid;grid-template-columns:repeat(${size === "phone" ? 6 : 4},1fr);gap:4px;font:14px sans-serif;color:#fff">${pick.map((s) => `<div>${Math.round((s.at - from) * 1000)} ms<img style="width:100%" src="data:image/jpeg;base64,${s.data}"></div>`).join("")}`);
    await sheet.screenshot({ path: outPath(`pack-flight-film-${NAME}${SLOW ? "-slow" : ""}${COLD ? "-cold" : ""}-${size}-${way}.png`), fullPage: true });
    await context.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
