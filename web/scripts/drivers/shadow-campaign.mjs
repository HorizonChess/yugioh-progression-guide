// A shadow match says so on the campaign, in the bar and on the run's card, and an ordinary rival's run doesn't.
// Pictures: out/shadow-campaign-<width>.png, -menu-<width>.png
//   API_BASE=... APP_BASE=... node scripts/drivers/shadow-campaign.mjs
import { BASE, launchBrowser, outPath } from "./_lib.mjs";
import { signUp } from "./_rival.mjs";

const browser = await launchBrowser();
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok) failures++; };
try {
    const you = await signUp(browser, `Tea${Date.now().toString(36).slice(-6)}`, { width: 1440, height: 900 });
    const page = await you.context.newPage();
    const start = (name, rival, shadow) => you.api("POST", "/api/series", { name, mode: "solo", startSetIndex: 0, packsPerSet: 24, rival, ...(shadow ? { shadow } : {}) });
    await start("Fair", "kaiba", false);
    await start("Shadow", "pegasus", true);
    for (const [width, height] of [[360, 740], [390, 740], [820, 1180], [844, 390], [1366, 700], [1440, 900]]) {
        await page.setViewportSize({ width, height });
        let tall = 0;
        for (const [name, shadow] of [["Fair", false], ["Shadow", true]]) {
            await page.goto(`${BASE}/menu/`, { waitUntil: "domcontentloaded" });
            const load = page.getByRole("button", { name: /^Load Game/i }).first(), card = page.locator(".run__open").filter({ has: page.locator("b", { hasText: name }) }).first();
            await load.or(card).first().waitFor({ timeout: 40000 });
            if (!(await card.count())) await load.click();
            await card.waitFor();
            if (shadow) await page.waitForTimeout(600);
            const meta = await card.locator(".run__meta").innerText();
            check(/shadow match vs/i.test(meta) === shadow, `${width} ${name}: its card says "${meta.replace(/\s+/g, " ")}"`);
            if (shadow) await page.screenshot({ path: outPath(`shadow-campaign-menu-${width}.png`) });
            await card.click();
            await page.waitForURL(/timeline/);
            await page.locator(".road-stop, .timeline-node").first().waitFor();
            await page.waitForTimeout(700);
            const plate = page.locator(".shadow-plate");
            check((await plate.count()) === (shadow ? 1 : 0), `${width} ${name}: ${shadow ? "the campaign says so" : "nothing on the campaign"}`);
            const reach = await page.evaluate(() => document.querySelector("main").scrollHeight);
            if (!shadow) { tall = reach; continue; }
            check(reach <= tall || width < 768 || height < 500, `${width}: it pushes nothing down (${tall} to ${reach})`);
            const caption = await page.locator(".timeline-node--current .timeline-node__caption").boundingBox({ timeout: 500 }).catch(() => null);
            const box = await plate.boundingBox();
            check(box.x >= 8 && box.x + box.width <= width - 8 && (height < 500 || box.y + box.height < height) && (!caption || caption.y + caption.height <= box.y), `${width}: the plate is on the screen, clear of the set's name (${Math.round(box.x)}..${Math.round(box.x + box.width)})`);
            await page.screenshot({ path: outPath(`shadow-campaign-${width}.png`) });
        }
    }
} finally { await browser.close(); }
process.exit(failures ? 1 : 0);
