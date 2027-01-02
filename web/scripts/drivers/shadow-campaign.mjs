// A shadow match shows violet: the rival's name in the bar, and the run's card, which says so, and an ordinary rival's run doesn't.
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
            const violet = await page.locator(".stage-rival--shadow").count() > 0;
            check(violet === shadow, `${width} ${name}: the rival's name in the bar is ${violet ? "violet" : "plain"}`);
            if (shadow) await page.screenshot({ path: outPath(`shadow-campaign-${width}.png`) });
        }
    }
} finally { await browser.close(); }
process.exit(failures ? 1 : 0);
