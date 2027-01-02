/**
 * The tutorial, as a new player meets it: NEW GAME asks whether they know the rules, what the game is, the duel against Joey
 * played by tapping only what he points at, to the win, then building a deck. SHOTS=1 keeps a picture of every step, FILM=1 a film. SIZE=390x844 (or a wide one).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { launchBrowser, outPath, BASE } from "./_lib.mjs";

const [w, h] = (process.env.SIZE ?? "390x844").split("x").map(Number), phone = w < 768;
const browser = await launchBrowser();
const page = await (await browser.newContext({ viewport: { width: w, height: h }, isMobile: phone, hasTouch: phone })).newPage();
if (process.env.MUTE) await page.addInitScript(() => { window.AudioContext = window.webkitAudioContext = undefined; HTMLMediaElement.prototype.play = () => Promise.resolve(); });
const errors = [], asked = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 200)));
page.on("request", (r) => /\/api\/|:4000\//.test(r.url()) && /duel/.test(r.url()) && asked.push(r.url()));
let n = 0;
// A film: the screen's frames as they change, put together by ffmpeg at the end; each line stays long enough to read.
const film = process.env.FILM ? { dir: outPath("film"), frames: [] } : null;
if (film) {
    rmSync(film.dir, { recursive: true, force: true });
    mkdirSync(film.dir, { recursive: true });
    const cast = await page.context().newCDPSession(page);
    cast.on("Page.screencastFrame", (f) => {
        const name = `${String(film.frames.length).padStart(5, "0")}.jpg`;
        writeFileSync(`${film.dir}/${name}`, Buffer.from(f.data, "base64"));
        film.frames.push({ name, at: f.metadata.timestamp });
        void cast.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    });
    await cast.send("Page.startScreencast", { format: "jpeg", quality: 85, everyNthFrame: 2 });
}
const read = (text) => (film ? page.waitForTimeout(Math.max(900, text.length * 22)) : null);
const shot = (name) => process.env.SHOTS && page.screenshot({ path: outPath(`tutorial-${w}-${String(n++).padStart(2, "0")}-${name}.png`) });
const fail = async (why) => {
    await page.screenshot({ path: outPath(`tutorial-${w}-FAIL.png`) });
    console.log("FAIL", why, errors);
    await browser.close();
    process.exit(1);
};

await page.goto(`${BASE}/menu/?start`, { waitUntil: "networkidle" });
await page.getByText("Do you know how to play").waitFor({ timeout: 15000 }).catch(() => fail("not asked about the rules"));
await page.waitForTimeout(600);
await shot("asked");
await page.getByRole("button", { name: /Teach me/ }).click();
async function lesson(part, pages) {
    for (let i = 1; i <= pages; i++) {
        await page.getByText(`${part} · ${i} of ${pages}`).waitFor({ timeout: 15000 }).catch(() => fail(`${part} ${i}`));
        await page.waitForTimeout(900);
        const bad = await page.evaluate(() => {
            const say = document.querySelector(".lesson__say").getBoundingClientRect(), show = [...document.querySelectorAll(".lesson__show > *")].map((x) => x.getBoundingClientRect());
            const broken = [...document.querySelectorAll(".lesson img")].filter((x) => x.complete && !x.naturalWidth).map((x) => x.src);
            return [document.documentElement.scrollWidth - innerWidth > 1 && "too wide", document.documentElement.scrollHeight - innerHeight > 1 && "too tall", show.some((r) => r.bottom > say.top + 30) && "covered by Yugi", broken.length && `no picture: ${broken}`].filter(Boolean);
        });
        if (bad.length) errors.push(`${part} ${i}: ${bad}`);
        await shot(`${part.replace(" ", "")}${i}`);
        await read(await page.locator(".lesson__tablet").textContent());
        await page.locator(".lesson__go .cartouche-btn").click();
    }
}
await lesson("The game", 6);

await page.locator(".coach").waitFor({ timeout: 40000 }).catch(() => fail("no duel"));
const began = Date.now();
const cdp = await page.context().newCDPSession(page);
await cdp.send("Performance.enable");
const memory = async () => {
    const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
    return `${Math.round(m.JSHeapUsedSize / 1e6)}MB heap, ${m.Nodes} nodes, ${m.JSEventListeners} listeners`;
};
const whole = await browser.newBrowserCDPSession();
await whole.send("Target.setDiscoverTargets", { discover: true });
whole.on("Target.targetCrashed", (e) => console.log(`PAGE CRASHED after ${((Date.now() - began) / 1000).toFixed(0)}s: ${e.status} ${e.errorCode}`));
let last = "", still = 0;
while (Date.now() - began < (film ? 300000 : 150000)) {
    const text = await page.locator(".coach p").textContent({ timeout: 300 }).catch(() => "");
    if (!text) { await page.waitForTimeout(150); continue; }
    if (text !== last) {
        await page.waitForTimeout(450);
        const covers = await page.evaluate(() => {
            const a = document.querySelector(".coach__tablet")?.getBoundingClientRect(), ring = document.querySelector(".coach-ring"), b = ring?.getBoundingClientRect();
            return !!a && !!b && ring.style.opacity === "1" && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        });
        console.log(`${((Date.now() - began) / 1000).toFixed(0)}s ${covers ? "COVERED " : ""}${text}${process.env.MEMORY ? ` [${await memory()}]` : ""}`);
        if (covers) errors.push(`he covers what he points at: ${text}`);
        await shot("duel");
        await read(text);
        last = text;
        still = 0;
    } else if (++still > 40) await fail(`stuck at: ${text}`);
    if (await page.locator(".coach-veil").count()) {
        if (text.startsWith("You did it")) break;
        await page.locator(".coach-veil").click({ timeout: 1000 }).catch(() => {});
        continue;
    }
    // What the ring is on, or a zone that glows.
    const at = await page.evaluate(() => {
        const ring = document.querySelector(".coach-ring");
        const r = ring?.style.opacity === "1" ? ring.getBoundingClientRect() : document.querySelector(".df-zone.is-offered")?.getBoundingClientRect();
        return r && r.width ? [r.left + r.width / 2, r.top + r.height / 2] : null;
    });
    if (at) await page.mouse.click(...at);
    await page.waitForTimeout(350);
}
if (!last.startsWith("You did it")) await fail(`not finished: ${last}`);
await page.waitForTimeout(700);
await shot("won");
await page.locator(".coach-veil").click();
await lesson("Your deck", 4);
await page.waitForURL(/menu/, { timeout: 8000 }).catch(() => fail("no way on after the win"));
await page.locator(".setup").waitFor({ timeout: 8000 }).catch(() => fail("the new run's form didn't open"));
if (await page.getByText("Do you know how to play").count()) errors.push("asked again after the tutorial");
if (asked.length) errors.push(`asked the server about a duel: ${asked[0]}`);
await shot("after");
console.log(errors.length ? `PROBLEMS\n${[...new Set(errors)].join("\n")}` : "ALL PASSED", `(${((Date.now() - began) / 1000).toFixed(0)}s in the duel)`);
if (film) {
    const list = film.frames.map((f, i) => `file '${f.name}'\nduration ${Math.max(0.01, (film.frames[i + 1]?.at ?? f.at + 1) - f.at).toFixed(3)}`).join("\n");
    writeFileSync(`${film.dir}/list.txt`, list);
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-i", "list.txt", "-vf", "fps=25,scale=trunc(iw/2)*2:trunc(ih/2)*2", "-pix_fmt", "yuv420p", "-crf", "24", "../tutorial.mp4"], { cwd: film.dir });
    rmSync(film.dir, { recursive: true, force: true });
}
await browser.close();
process.exit(errors.length ? 1 : 0);
