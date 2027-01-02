// The campaign's button and the empty altar's: "Play" in a run with a rival, "Record" in a solo one.
//   API_BASE=http://localhost:4000 APP_BASE=http://localhost:3000 node scripts/drivers/play-label.mjs      (from web/)
import { BASE, launchBrowser, outPath } from "./_lib.mjs";

const API = process.env.API_BASE || "http://localhost:4100", NAME = `Pl${Date.now().toString(36).slice(-6)}`;
let failures = 0;
const check = (ok, label) => (console.log(`${ok ? "PASS" : "FAIL"}  ${label}`), ok || failures++);
const browser = await launchBrowser(), context = await browser.newContext({ viewport: { width: 390, height: 780 } }), page = await context.newPage();
try {
    await context.request.post(`${API}/api/auth/signup`, { headers: { origin: BASE }, data: { email: `${NAME.toLowerCase()}@example.com`, password: "heart of the cards", duelistName: NAME } });
    const me = await (await context.request.get(`${API}/api/auth/me`)).json();
    for (const [want, other, extra] of [["Record", "Play", {}], ["Play", "Record", { rival: "kaiba" }]]) {
        const res = await context.request.post(`${API}/api/series`, { headers: { origin: BASE }, data: { name: `${want} run`, mode: "solo", startSetIndex: 0, packsPerSet: 10, ...extra } }), made = await res.json();
        check(res.ok(), `${want}: run made ${res.ok() ? "" : JSON.stringify(made)}`);
        await page.goto(`${BASE}/favicon.ico`);
        await page.evaluate(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("ygo-guide", "off"); }, [`activeSeriesId:${me.user?.id ?? me.id}`, made.id ?? made.series?.id]);
        for (const [size, width, height] of [["phone", 390, 780], ["desktop", 1440, 900]]) {
            await page.setViewportSize({ width, height });
            await page.goto(`${BASE}/timeline/`, { waitUntil: "networkidle" });
            await page.getByRole("link", { name: want, exact: true }).waitFor({ timeout: 15000 });
            check((await page.getByRole("link", { name: other, exact: true }).count()) === 0, `${size}: the campaign says ${want} only`);
            await page.screenshot({ path: outPath(`play-label-${want}-${size}.png`) });
        }
        await page.goto(`${BASE}/rewards/`, { waitUntil: "networkidle" });
        await page.getByRole("link", { name: `${want} a match` }).waitFor({ timeout: 15000 });
        check(true, `the empty altar says ${want} a match`);
    }
} catch (e) { await page.screenshot({ path: outPath("play-label-fail.png") }); check(false, String(e).slice(0, 400)); }
await browser.close();
console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);
