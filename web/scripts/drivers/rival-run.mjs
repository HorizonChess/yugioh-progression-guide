// A solo run against a bot rival: made in New Game, its packs opened, the match played from the Play
// screen and booked by itself, and the reward waiting after it.
//   npm run test-server -w @ygo/api; npm run dev -w web; API_BASE=... APP_BASE=... node web/scripts/drivers/rival-run.mjs   (PHONE=1 for a phone, SHADOW=1 for a shadow match)
import { BASE, launchBrowser, outPath } from "./_lib.mjs";
import { signUp } from "./_rival.mjs";

const phone = process.env.PHONE === "1", shadow = process.env.SHADOW === "1", tag = (phone ? "phone" : "desktop") + (shadow ? "-shadow" : "");
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok) failures++; };
const browser = await launchBrowser();
const you = await signUp(browser, `Yugi${Date.now().toString(36).slice(-5)}`, phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
const page = await you.context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const button = (name) => page.getByRole("button", { name });
const shot = (name) => page.screenshot({ path: outPath(`rival-run-${name}-${tag}.png`) });
try {
    await page.goto(`${BASE}/menu/`);
    await button(/new game/i).first().click();
    await button(/^Bot rival$/).click();
    await button(/Seto Kaiba/).click();
    if (shadow) await button(/^Shadow match$/).click();
    await page.waitForTimeout(1200);
    await shot("setup");
    await button(/Begin/).click();
    await page.waitForURL(/timeline/, { timeout: 30000 });
    const { series } = await you.api("GET", "/api/series");
    const id = series[0].id;
    check(series[0].rival?.duelist === "kaiba", "the run is against Kaiba");
    check(!!series[0].rival?.shadow === shadow, shadow ? "it's a shadow match" : "it's a fair match");
    // (In person, from the right edge; then a moment for the words to be typed.)
    const says = () => page.locator(".guide--rival.guide--on [role=note], .rival-words.is-on").textContent({ timeout: 9000 }).catch(() => null);
    const opened = await you.api("POST", `/api/series/${id}/packs/open`, {});
    const session = opened.session ?? opened;
    await you.api("POST", `/api/series/${id}/packs/${session.id}/save`);
    const left = new Map(), main = [];
    for (const c of session.packs.flat()) if ((left.get(c.id) ?? 0) < 3 && main.length < 40 && !/Fusion|Ritual/.test(c.type)) { left.set(c.id, (left.get(c.id) ?? 0) + 1); main.push(c.id); }
    await you.api("PUT", `/api/series/${id}/decks/main`, { name: "Main", mainDeck: main, extraDeck: [], sideDeck: [] });
    await page.goto(`${BASE}/record-match/`);
    await button(/Duel Seto Kaiba/).waitFor({ timeout: 30000 });
    const before = await says();
    await page.waitForTimeout(2500);
    await shot("play");
    check(!!before, `Kaiba has a word before the match: ${before}`);
    check((await page.getByText("Played it somewhere else?").count()) === 0, "nothing to record by hand");
    const t = Date.now();
    await button(/Duel Seto Kaiba/).click();
    await page.waitForURL(/duel/, { timeout: 60000 });
    console.log(`      the match opened after ${Date.now() - t} ms`);
    await page.getByText("Game 1 of 3").waitFor({ timeout: 30000 });
    await page.goto(`${BASE}/record-match/`);
    await button(/Back to your match/).click();
    for (let i = 0; i < 60 && !(await page.locator(".df-phases").count()); i++) {
        for (const n of ["Paper", "Duel!", "Go second"]) if (await page.getByRole("button", { name: n, exact: true }).count()) await page.getByRole("button", { name: n, exact: true }).click().catch(() => {});
        await page.waitForTimeout(400);
    }
    await page.waitForTimeout(6000);
    await shot("duel");
    for (const game of [1, 2]) {
        if (game === 2) {
            await button(/On to game 2/).click();
            await page.getByText("Game 2 of 3").waitFor({ timeout: 20000 });
            for (let i = 0; i < 60 && !(await page.locator(".df-phases").count()); i++) {
                for (const n of [/^Keep the deck/, /^Go second/, /^Duel!/]) if (await button(n).count()) await button(n).first().click({ timeout: 800 }).catch(() => {});
                await page.waitForTimeout(400);
            }
        }
        await page.locator(".df-phases").waitFor({ timeout: 30000 });
        await page.waitForTimeout(2500);
        await button("Duel menu").click();
        await page.getByRole("button", { name: "Surrender", exact: true }).click();
        await page.getByRole("button", { name: "Surrender", exact: true }).click();
        await page.locator(".df-result").waitFor({ timeout: 20000 });
        const word = await says();
        check(!!word, `and as game ${game} ends: ${word}`);
    }
    await page.waitForTimeout(2500);
    await shot("result");
    await button(/To your pity packs/).click();
    await page.waitForURL(/rewards/, { timeout: 20000 });
    await page.waitForTimeout(2500);
    await shot("rewards");
    const after = await you.api("GET", `/api/series/${id}`);
    check(after.series.matchHistory.length === 1 && after.series.currentSetIndex === 1, "the match is booked and the run moved on");
    check(after.me.rewards.some((r) => r.prizeId === "pity-packs"), "the pity packs are there");
    await page.goto(`${BASE}/record-match/`);
    await button(/Duel Seto Kaiba/).waitFor({ timeout: 30000 });
    const next = await says();
    await page.waitForTimeout(1500);
    await shot("next");
    check(!!next && next !== before, `and before the next one: ${next}`);
} catch (e) {
    check(false, String(e).slice(0, 600));
    await shot("failed");
}
check(!errors.length, `no page errors ${errors.slice(0, 2).join(" | ")}`);
await browser.close();
process.exit(failures ? 1 : 0);
