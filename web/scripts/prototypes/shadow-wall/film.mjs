// Films the three versions side by side, with the real campaign screen over them.
//   PW_CHANNEL=chrome API_BASE=... APP_BASE=... node scripts/prototypes/shadow-wall/film.mjs [seconds] [stills]   (from web/; needs ffmpeg)
// Writes scripts/drivers/out/shadow-wall.mp4, or with `stills` a sheet of moments (shadow-wall-stills.png).
import { createServer } from "node:http";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
import { BASE, launchBrowser, outPath } from "../../drivers/_lib.mjs";
import { signUp } from "../../drivers/_rival.mjs";

const seconds = Number(process.argv[2] ?? 30), stills = process.argv[3] === "stills", FPS = 24, W = 1716, H = 1136, JOBS = 3;
const files = createServer((q, s) => { try { const p = new URL(q.url, "http://x").pathname; s.setHeader("content-type", p.endsWith(".html") ? "text/html" : p.endsWith(".png") ? "image/png" : "image/webp"); s.end(readFileSync(`.${p}`)); } catch { s.statusCode = 404; s.end(); } }).listen(0);
const at = `http://localhost:${files.address().port}/scripts/prototypes/shadow-wall/index.html`;
const browser = await launchBrowser();
try {
    const you = await signUp(browser, `Mai${Date.now().toString(36).slice(-6)}`, { width: 412, height: 810 }, { deviceScaleFactor: 2 });
    const { series: { id } } = await you.api("POST", "/api/series", { name: "S", mode: "solo", startSetIndex: 4, packsPerSet: 10, rival: "yami_yugi", shadow: true });
    const me = await you.api("GET", "/api/auth/me"), app = await you.context.newPage();
    await app.addInitScript(([k, v]) => localStorage.setItem(k, v), [`activeSeriesId:${(me.user ?? me).id}`, id]);
    await app.goto(`${BASE}/timeline/`);
    await app.locator(".road-stop--current").waitFor({ timeout: 40000 });
    await app.addStyleTag({ content: "nextjs-portal, .shadow-mist, .wall-torch, .arena-3d, .fixed.z-\\[-1\\] { display: none !important } html, body { background: transparent !important }" });
    await app.waitForTimeout(3000);
    await app.screenshot({ path: outPath("shadow-wall-overlay.png"), omitBackground: true });
    const open = async () => { const p = await browser.newPage({ viewport: { width: W, height: H } }); p.on("pageerror", (e) => console.log("ERROR", e.message)); await p.goto(at); await p.evaluate(() => window.ready); return p; };
    if (stills) {
        const p = await open(), shots = [];
        for (let i = 0; i < 6; i++) { await p.evaluate((t) => window.draw(t), i * seconds / 6); shots.push(await sharp(await p.screenshot()).resize(Math.round(W / 2)).toBuffer()); }
        await sharp({ create: { width: 3 * W / 2, height: H, channels: 3, background: "#000" } }).composite(shots.map((input, i) => ({ input, left: (i % 3) * W / 2, top: Math.floor(i / 3) * H / 2 }))).png().toFile(outPath("shadow-wall-stills.png"));
    } else {
        const dir = outPath("shadow-wall-frames"), total = seconds * FPS; let done = 0;
        mkdirSync(dir, { recursive: true });
        const t0 = Date.now();
        await Promise.all(Array.from({ length: JOBS }, async (_, j) => { const p = await open(); for (let i = j; i < total; i += JOBS) { await p.evaluate((t) => window.draw(t), i / FPS); await p.screenshot({ path: `${dir}/${String(i).padStart(5, "0")}.jpg`, type: "jpeg", quality: 93 }); if (++done % 120 === 0) console.log(`${done}/${total} frames, ${Math.round((Date.now() - t0) / 1000)} s`); } }));
        execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", `${dir}/%05d.jpg`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "21", "-movflags", "+faststart", outPath("shadow-wall.mp4")]);
        rmSync(dir, { recursive: true });
    }
} finally { await browser.close(); files.close(); }
