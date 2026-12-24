// The trained bot (src/lib/duel/net-bot.ts): a Hard match loads the net, its card data and ONNX
// Runtime from the site's /bot/, the bot plays its turns with it (no "didn't load" or "failed" warning
// from the worker) until it wins against a player who only passes, quickly. Then: if the net can't be
// fetched, the hand-made hard bot plays on; and Normal and Easy matches play with the net too.
//
//   npm run test-server -w @ygo/api, and the web dev server pointed at it
//   node web/scripts/drivers/duel-net-bot.mjs          (PHONE=1 for a phone; ONLY=levels: just Normal and Easy; GPU=1 PW_CHANNEL=chrome: Hard must look ahead on the graphics chip; GPU=0: the short way on the processor)
import { launchBrowser, makeSave, outPath, seedStorage, STORE_KEY, throughPregame, openBotsArena } from "./_lib.mjs";

const phone = process.env.PHONE === "1";
let failures = 0;
const check = (ok, label) => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
    if (!ok) failures++;
};

const MAIN = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 89631139, 28279543, 9159938, 53375573, 36996508, 43500484, 40826495, 15025844];
const deck = { id: "d1", name: "Levels", mainDeck: Array.from({ length: 40 }, (_, i) => MAIN[i % MAIN.length]), sideDeck: [], extraDeck: [] };
const save = makeSave({ currentSetIndex: 0, collection: Object.fromEntries(MAIN.map((id) => [`${id}_LOB_Common`, 3])), savedDecks: [deck] });

const browser = await launchBrowser();

/** A page that notes the worker's warnings, the /bot/ files fetched, and how long the bot takes before your next question. */
async function newPage({ blockNet = false } = {}) {
    const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const log = { errors: [], warnings: [], files: [], ahead: "", light: false };
    page.on("pageerror", (e) => log.errors.push(e.message));
    page.on("worker", (w) => w.on("console", (m) => {
        if (m.type() === "warning") log.warnings.push(m.text());
        if (/looks ahead (a little )?from here/.test(m.text())) log.ahead = m.text();
        if (/ahead a little/.test(m.text())) log.light = true;
    }));
    ctx.on("response", (r) => /\/bot\//.test(r.url()) && log.files.push(`${r.status()} ${r.url().replace(/^.*\/bot\//, "")}`));
    await page.addInitScript(() => {
        const Real = window.Worker;
        window.__thinks = [];
        window.Worker = class extends Real {
            constructor(...args) {
                super(...args);
                let sentAt = 0;
                const post = this.postMessage.bind(this);
                this.postMessage = (m, ...rest) => {
                    if (m?.type === "answer") sentAt = performance.now();
                    return post(m, ...rest);
                };
                this.addEventListener("message", (e) => {
                    if (!sentAt || e.data?.type !== "state" || !e.data.state.prompt) return;
                    window.__thinks.push(Math.round(performance.now() - sentAt));
                    sentAt = 0;
                });
            }
        };
    });
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off", duelPrefs: JSON.stringify({ sound: false }) });
    // (After seeding: with a route set, the seeding page's load is aborted.)
    if (blockNet) await ctx.route(/\/bot\/.*\.onnx$/, (route) => route.fulfill({ status: 404, body: "" }));
    return { page, log, ctx };
}

async function startMatch(page, level) {
    await openBotsArena(page);
    if (phone && !(await page.locator(".op-side.is-open").count())) {
        await page.locator(".op-door__lintel").click().catch(() => {});
        await page.locator(".op-side.is-open").waitFor({ timeout: 3000 }).catch(() => {});
    }
    await page.getByRole("radio", { name: "Practice Bot", exact: true }).click();
    await page.getByRole("radio", { name: level }).click();
    await page.getByRole("button", { name: /^Duel the bot/ }).click();
    await page.waitForURL(/duel/, { timeout: 30000 });
    await throughPregame(page);
}

/** Passes every turn and says no to everything, until the game is over or `maxTurn`. Returns the last turn seen. */
async function passUntil(page, maxTurn) {
    const turnLabel = page.getByText(/^Turn \d+/).first();
    const turnNo = async () => Number((/Turn (\d+)/.exec((await turnLabel.textContent().catch(() => "")) ?? "") ?? [])[1] ?? 0);
    const end = page.getByRole("tab", { name: "End", exact: true }).and(page.locator(":enabled"));
    const pass = page.getByRole("button", { name: /^(Pass|No|Don't)/ }).first();
    const over = page.locator(".df-result");
    let turn = 0;
    for (let step = 0; step < 200; step++) {
        if (await over.count()) break;
        turn = Math.max(turn, await turnNo());
        if (turn >= maxTurn) break;
        const discard = page.locator(".df-hand__card.is-glow").first();
        await end.or(pass).or(discard).or(over).first().waitFor({ timeout: 90000 });
        if (await over.count()) break;
        await page.waitForTimeout(500);
        if (await page.getByText("Choose the card to discard").count()) await discard.dispatchEvent("click").catch(() => {});
        else if (await pass.count()) await pass.click().catch(() => {});
        else await end.click().catch(() => {});
        await page.waitForTimeout(300);
    }
    return { turn, over: (await over.count()) > 0 };
}

const tag = phone ? "phone" : "desktop";
try {
    // 1. Hard: the trained bot.
    if (process.env.ONLY !== "levels") {
        const { page, log, ctx } = await newPage();
        const t0 = Date.now();
        await startMatch(page, "Hard");
        const { turn, over } = await passUntil(page, 16);
        await page.screenshot({ path: outPath(`duel-net-bot-hard-${tag}.png`) });
        const result = over ? ((await page.locator(".df-result").textContent()) ?? "").replace(/\s+/g, " ").slice(0, 80) : "";
        const got = (f) => log.files.some((x) => x.startsWith("200 ") && x.endsWith(f));
        check(got("taught-00240.onnx") && got("taught-00240.bin") && got("ort-wasm-simd-threaded.wasm"), `the net, its card data and the runtime are fetched (${log.files.join(", ")})`);
        check(!log.warnings.some((w) => /trained/.test(w)), `the trained bot plays, without falling back (${log.warnings.join(" | ") || "no warnings"})`);
        check(over && /lost|Practice Bot/i.test(result), `it wins against a player who only passes (turn ${turn}: ${result || "not over"})`);
        if (process.env.GPU === "0") check(!!log.ahead && log.light, `it looks ahead the short way on the processor (${log.ahead || "never started"})`);
        if (process.env.GPU === "1") check(!log.light && !!log.ahead && !log.warnings.some((w) => /looking ahead/.test(w)), `it looks ahead on the graphics chip (${log.ahead || "never started"})`);
        const thinks = await page.evaluate(() => window.__thinks);
        const sorted = [...thinks].sort((a, b) => a - b);
        // (What's timed includes the board playing out the bot's whole turn.)
        check(thinks.length > 0 && sorted[sorted.length >> 1] < 4000, `it's quick: back to you in a median ${sorted[sorted.length >> 1]} ms, slowest ${sorted.at(-1)} ms (${thinks.length} waits; ${((Date.now() - t0) / 1000).toFixed(0)} s in all)`);
        check(log.errors.length === 0, `no page errors${log.errors.length ? `: ${log.errors.join("; ")}` : ""}`);
        await ctx.close();
    }
    // 2. The net can't be fetched: the hand-made hard bot plays on.
    if (process.env.ONLY !== "levels") {
        const { page, log, ctx } = await newPage({ blockNet: true });
        await startMatch(page, "Hard");
        const { turn } = await passUntil(page, 4);
        check(log.warnings.some((w) => /didn't load; the hand-made one plays/.test(w)), `without the net, the worker says so (${log.warnings[0]?.slice(0, 80) ?? "no warning"})`);
        check(turn >= 4 || (await page.locator(".df-result").count()) > 0, `and the game goes on with the hand-made bot (turn ${turn})`);
        check(log.errors.length === 0, `no page errors${log.errors.length ? `: ${log.errors.join("; ")}` : ""}`);
        await ctx.close();
    }
    // 3. Normal and Easy: the net plays them too.
    for (const level of ["Normal", "Easy"]) {
        const { page, log, ctx } = await newPage();
        await startMatch(page, level);
        const { turn, over } = await passUntil(page, 5);
        check(log.files.some((x) => x.startsWith("200 ") && x.endsWith(".onnx")), `${level}: the net is fetched (${log.files.join(", ") || "nothing from /bot/"})`);
        check(!log.warnings.some((w) => /trained/.test(w)), `${level}: the trained bot plays, without falling back (${log.warnings.join(" | ") || "no warnings"})`);
        check(turn >= 5 || over, `${level}: the game goes on (turn ${turn})`);
        check(log.errors.length === 0, `${level}: no page errors${log.errors.length ? `: ${log.errors.join("; ")}` : ""}`);
        await ctx.close();
    }
} catch (e) {
    console.log("FAIL ", e.message);
    failures++;
}
await browser.close();
process.exit(failures ? 1 : 0);
