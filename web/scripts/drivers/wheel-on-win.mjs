// A win's wheel is spun when it's won: an unspun one is never kept on the Rewards altar, it comes up by
// itself on Play / Record, and once spun its prize waits on the altar and the next match is on the board.
//   API_BASE=... APP_BASE=... node scripts/drivers/wheel-on-win.mjs        (from web/; PHONE=1 for a phone)
import { BASE, launchBrowser, outPath } from "./_lib.mjs";
import { signUp } from "./_rival.mjs";

const phone = process.env.PHONE === "1", tag = phone ? "phone" : "desktop";
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok) failures++; };
const browser = await launchBrowser();
try {
    const you = await signUp(browser, `Mai${Date.now().toString(36).slice(-6)}`, phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    const rival = await signUp(browser, `Joey${Date.now().toString(36).slice(-6)}`);
    // (A duo's wheel: 11 wedges, the odd number.)
    const { series: { id } } = await you.api("POST", "/api/series", { name: "Wheel", mode: "duo", startSetIndex: 0, packsPerSet: 10 });
    await rival.api("POST", "/api/invites/accept", { code: (await you.api("POST", `/api/series/${id}/invites`)).code });
    for (const p of [you, rival]) {
        const { session } = await p.api("POST", `/api/series/${id}/packs/open`, {});
        await p.api("POST", `/api/series/${id}/packs/${session.id}/save`);
    }
    const { report } = await you.api("POST", `/api/series/${id}/matches`, { result: "win" });
    await rival.api("POST", `/api/series/${id}/matches/${report.id}/confirm`);
    const mine = async () => (await you.api("GET", `/api/series/${id}`)).me.rewards;
    check((await mine())[0]?.prizeId === "wheel-spin", "the win left an unspun wheel");
    const page = await you.context.newPage(), me = await you.api("GET", "/api/auth/me"), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${BASE}/favicon.ico`);
    await page.evaluate(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("ygo-guide", "off"); }, [`activeSeriesId:${(me.user ?? me).id}`, id]);

    await page.goto(`${BASE}/rewards/`);
    await page.waitForURL(/record-match/, { timeout: 30000 });
    const spin = page.getByRole("button", { name: "Spin the wheel" });
    await spin.waitFor({ timeout: 20000 });
    check(true, "the Rewards page leads to the wheel");
    await page.waitForTimeout(900);
    await page.screenshot({ path: outPath(`wheel-on-win-${tag}.png`) });
    await page.goto(`${BASE}/record-match/`);
    await spin.waitFor({ timeout: 20000 });
    check(true, "Play / Record opens on the wheel");
    await spin.click();
    await page.getByRole("button", { name: "Claim prize" }).click({ timeout: 15000 });
    await page.waitForURL(/rewards/, { timeout: 15000 });
    await page.locator(".rw-info h2").waitFor({ timeout: 15000 });
    await page.waitForTimeout(1500);
    check(/rewards/.test(page.url()), "once spun, the altar keeps its prize");
    check((await page.getByText("Spin the Wheel").count()) === 0, "with no wheel to spin on it");
    check((await mine()).every((r) => r.prizeId !== "wheel-spin"), "and none left unspun");
    await page.goto(`${BASE}/record-match/`);
    await page.getByText("Play the duel").first().waitFor({ timeout: 20000 });
    check((await spin.count()) === 0, "the next match is on the board");
    check(!errors.length, `no page errors ${errors.join(" | ")}`);
} catch (e) {
    check(false, String(e).slice(0, 400));
} finally {
    await browser.close();
}
console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);
