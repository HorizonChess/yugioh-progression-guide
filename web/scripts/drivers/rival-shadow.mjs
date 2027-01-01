// A shadow match in the real app: the rival's cheats run on this device with the trained bot looking ahead, nothing on the page
// gives them away, and the same duel comes back after a reload (it's built again from its answers, cheats and all).
//   npm run test-server -w @ygo/api; npm run dev -w web; API_BASE=... APP_BASE=... node web/scripts/drivers/rival-shadow.mjs yami_yugi|pegasus|joey
import { BASE, launchBrowser, outPath, throughPregame } from "./_lib.mjs";
import { signUp } from "./_rival.mjs";

const who = process.argv[2] ?? "yami_yugi", TURNS = Number(process.env.TURNS ?? 7);
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "PASS" : "FAIL"}  ${who}: ${label}`); if (!ok) failures++; };
const browser = await launchBrowser();
const you = await signUp(browser, `Tea${Date.now().toString(36).slice(-6)}`, { width: 1440, height: 900 });
const page = await you.context.newPage();
const errors = [], notes = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("worker", (w) => w.on("console", (m) => notes.push(`${m.type()}: ${m.text()}`)));
/** The table as it lies: every card's picture, the Life Points and the turn. */
const table = () => page.evaluate(() => ({
    // (Less the preview beside the board, which is empty after a reload, and the log's own lines.)
    cards: [...document.querySelectorAll("img")].filter((i) => !i.closest(".df-detail")).map((i) => i.src.split("/").pop()).filter((n) => /^\d+\./.test(n)).sort(),
    words: (document.body.innerText.match(/LP\s*\d+|\d+ in hand/g) ?? []).map((w) => w.replace(/\s+/g, " ")).sort(),
}));
const lines = () => page.locator(".df-log__list li").allTextContents();
try {
    const made = await you.api("POST", "/api/series", { name: "Shadow", mode: "solo", startSetIndex: 0, packsPerSet: 24, rival: who, shadow: true });
    const id = made.series.id;
    const opened = await you.api("POST", `/api/series/${id}/packs/open`, {}), session = opened.session ?? opened;
    await you.api("POST", `/api/series/${id}/packs/${session.id}/save`);
    // The sturdiest monsters of the packs, so the duel lasts a while.
    const left = new Map(), main = [];
    for (const c of session.packs.flat().filter((c) => /Monster/.test(c.type) && !/Fusion|Ritual/.test(c.type)).sort((a, b) => (b.def ?? 0) - (a.def ?? 0))) {
        if ((left.get(c.id) ?? 0) < 3 && main.length < 40) { left.set(c.id, (left.get(c.id) ?? 0) + 1); main.push(c.id); }
    }
    await you.api("PUT", `/api/series/${id}/decks/main`, { name: "Main", mainDeck: main, extraDeck: [], sideDeck: [] });
    // (The run was made behind the page's back: its match is started the same way, and opened by its address.)
    const { duel } = await you.api("POST", `/api/series/${id}/duels`, { deckId: "main", against: "run" });
    await page.goto(`${BASE}/duel/?id=${duel.id}`);
    await throughPregame(page);
    const end = page.getByRole("tab", { name: "End", exact: true }).and(page.locator(":enabled"));
    const pass = page.getByRole("button", { name: /^(Pass|No|Don't)/ }).first(), over = page.locator(".df-result"), discard = page.locator(".df-hand__card.is-glow").first();
    const turn = async () => Number(/Turn (\d+)/.exec((await page.getByText(/^Turn \d+/).first().textContent().catch(() => "")) ?? "")?.[1] ?? 0);
    for (let i = 0; i < 120 && !(await over.count()) && (await turn()) < TURNS; i++) {
        await end.or(pass).or(discard).or(over).first().waitFor({ timeout: 60000 });
        await page.waitForTimeout(250);
        if (await page.getByText("Choose the card to discard").count()) await discard.dispatchEvent("click").catch(() => {});
        else if (await pass.count()) await pass.click({ timeout: 1500 }).catch(() => {});
        else if (await end.count()) await end.click({ timeout: 1500 }).catch(() => {});
    }
    const done = !!(await over.count());
    check(done || (await turn()) >= TURNS, `played ${done ? "to the end" : `${await turn()} turns`}`);
    if (!done) await end.or(pass).or(discard).first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(1500);
    const before = await lines();
    await page.screenshot({ path: outPath(`rival-shadow-${who}.png`) });
    check(!before.some((l) => /heart of the cards|shadow|millennium|cheat/i.test(l)), "the log gives nothing away");
    const twos = before.filter((l) => / drew 2 cards/.test(l));
    console.log(`      ${before.length} lines; draws of two: ${twos.length}; ${notes.filter((n) => /ahead/.test(n)).slice(0, 1)}`);
    if (!done) {
        const was = await table();
        await page.reload();
        // (When the bot won rock-paper-scissors, the showdown is played again, and waits for Duel!.)
        await throughPregame(page);
        await end.or(pass).or(discard).first().waitFor({ timeout: 60000 });
        await page.waitForTimeout(2500);
        const is = await table();
        check(was.cards.length > 3 && JSON.stringify(was) === JSON.stringify(is), `the same table after a reload (${was.cards.length} cards, ${was.words.join(", ")})`);
        if (JSON.stringify(was) !== JSON.stringify(is)) console.log(JSON.stringify(was), "\nNOW", JSON.stringify(is));
    }
} catch (e) {
    check(false, String(e).slice(0, 500));
    await page.screenshot({ path: outPath(`rival-shadow-${who}-failed.png`) }).catch(() => {});
}
const bad = notes.filter((n) => /^(warning|error)/.test(n) && !/onnxruntime/.test(n)); // (the runtime notes which chip runs what, as errors)
check(!errors.length && !bad.length, `no errors ${[...errors, ...bad].slice(0, 3).join(" | ").slice(0, 400)}`);
await browser.close();
process.exit(failures ? 1 : 0);
