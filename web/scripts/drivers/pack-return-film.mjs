// Coming back to a half-opened pack from the campaign: one move, filmed. No frame shows the cards
// leaping: each travels from the middle to its place. Pictures: out/pack-return-<screen>.png (a strip).
//
//   node scripts/drivers/pack-return-film.mjs      (with the dev server and the API; FLIPS=0: none turned yet)
import { API } from "./_rival.mjs";
import { BASE, launchBrowser, outPath } from "./_lib.mjs";

const browser = await launchBrowser();
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok) failures++; };
const run = async (screen, flips) => {
    const phone = screen === "phone", tag = `${screen}, ${flips} turned`;
    const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1440, height: 900 } });
    const name = `Rt${phone ? "p" : "d"}${flips}${Date.now().toString(36).slice(-5)}`;
    const post = async (path, data) => { const r = await context.request.post(`${API}${path}`, { headers: { origin: BASE }, data }); if (!r.ok()) throw new Error(`${path} ${r.status()}`); return r.status() === 204 ? null : r.json(); };
    await post("/api/auth/signup", { email: `${name.toLowerCase()}@example.com`, password: "heart of the cards", duelistName: name });
    const me = await (await context.request.get(`${API}/api/auth/me`)).json();
    const made = await post("/api/series", { name: "Return", mode: "solo", startSetIndex: 0, packsPerSet: 12 }), id = made.id ?? made.series.id;
    const { session } = await post(`/api/series/${id}/packs/open`, {});
    if (flips) await context.request.patch(`${API}/api/series/${id}/packs/${session.id}/flips`, { headers: { origin: BASE }, data: { flipped: Array.from({ length: flips }, (_, i) => i) } });
    const page = await context.newPage(), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${BASE}/favicon.ico`);
    await page.evaluate(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("ygo-guide", "off"); }, [`activeSeriesId:${me.user?.id ?? me.id}`, id]);
    await page.goto(`${BASE}/packs/`, { waitUntil: "networkidle" }); // (the dev server compiles it now, not on film)
    await page.goto(`${BASE}/timeline/`, { waitUntil: "networkidle" });
    const open = page.getByRole("link", { name: "Open Packs" }).first();
    await open.waitFor({ timeout: 30000 });
    await page.waitForTimeout(800);
    await page.evaluate(() => {
        window.__film = [];
        const t0 = performance.now(), tick = () => {
            const mid = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]; };
            const seen = (e) => getComputedStyle(e).visibility !== "hidden" && Number(getComputedStyle(e).opacity) > 0.05;
            window.__film.push({ t: Math.round(performance.now() - t0), fly: document.querySelectorAll("[data-pack-flight]").length, packs: [...document.querySelectorAll(".ps-pack")].filter(seen).map(mid), cards: [...document.querySelectorAll(".ps-card")].filter(seen).map(mid) });
            if (performance.now() - t0 < 9000) requestAnimationFrame(tick);
        };
        tick();
    });
    await open.dispatchEvent("click");
    const shots = [];
    const from = Date.now();
    while (Date.now() - from < 7000) {
        const on = await page.evaluate(() => !!document.querySelector(".ps-stage > *"));
        if (on || shots.length % 3 === 0) shots.push(await page.screenshot({ type: "jpeg", quality: 60 }));
        else shots.push(null);
        if (shots.filter((_, i) => i).length > 60) break;
        await page.waitForTimeout(on ? 20 : 120);
        if (on && !page.__on) { page.__on = Date.now(); page.__at = shots.length - 1; }
        if (page.__on && Date.now() - page.__on > 1900) break;
    }
    const film = await page.evaluate(() => window.__film);
    const strip = shots.slice(Math.max(0, (page.__at ?? 0) - 3)).filter(Boolean).slice(0, 12), sheet = await context.newPage();
    await sheet.setViewportSize({ width: 1600, height: phone ? 1180 : 780 });
    await sheet.setContent(`<body style="margin:0;background:#222;display:grid;grid-template-columns:repeat(${phone ? 6 : 4},1fr);gap:4px">${strip.map((s) => `<img style="width:100%" src="data:image/jpeg;base64,${s.toString("base64")}">`).join("")}`);
    await sheet.screenshot({ path: outPath(`pack-return-${screen}-${flips}.png`), fullPage: true });
    if (flips) {
        const first = film.find((f) => f.cards.length), last = film.at(-1), far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
        const reach = first ? Math.max(...first.cards.map((c) => far(c, first.cards[0]))) : 0;
        check(!!first && reach < 120, `${tag}: the cards start together in the middle (${Math.round(reach)}px apart at most)`);
        let leap = 0;
        for (let i = 1; i < film.length; i++) if (film[i].cards.length === film[i - 1].cards.length && film[i].t - film[i - 1].t < 40) film[i].cards.forEach((c, k) => { leap = Math.max(leap, far(c, film[i - 1].cards[k])); });
        check(leap < 170, `${tag}: none leaps (at most ${Math.round(leap)}px in a frame)`);
        check(last.cards.length >= 5 && last.fly === 0, `${tag}: they're all out, no flying pack left`);
        check(await page.locator(".ps-card--flipped").count() === flips, `${tag}: still ${flips} face up`);
    } else {
        const both = film.filter((f) => f.fly && f.packs.length).length;
        check(both <= 6, `${tag}: never two packs at once, but for the hand-over (${both} frames)`);
        check(film.at(-1).packs.length === 1 && film.at(-1).fly === 0, `${tag}: the pack is there to tear`);
    }
    check(!errors.length, `${tag}: no page errors ${errors.join(" | ")}`);
    await context.close();
};
for (const r of await Promise.allSettled((process.env.ONLY ? [["desktop", 3]] : [["desktop", 3], ["phone", 3], ["desktop", 0], ["phone", 0]]).map((a) => run(...a)))) if (r.status === "rejected") check(false, r.reason.message.split("\n")[0]);
await browser.close();
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
