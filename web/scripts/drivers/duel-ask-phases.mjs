// "Ask me to respond: also in Draw and Standby Phases": with a Trap Set, a solo duel asks once in
// each Draw and Standby Phase (the rival's and yours), and saying No to one doesn't bring the same
// phase's question back. The duel menu steps through the three settings.
//
//   npm run test-server -w @ygo/api, and the web dev server pointed at it
//   node web/scripts/drivers/duel-ask-phases.mjs          (PHONE=1 for a phone)
import { launchBrowser, makeSave, outPath, seedStorage, STORE_KEY, throughPregame, openBotsArena, soloDuel } from "./_lib.mjs";

const phone = process.env.PHONE === "1";
let failures = 0;
const check = (ok, label) => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
    if (!ok) failures++;
};

const WABOKU = 12607053;
const MAIN = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 89631139, 28279543, 9159938, 53375573, 36996508, 43500484, 40826495];
const deck = { id: "d1", name: "Waboku", mainDeck: [WABOKU, WABOKU, WABOKU, ...Array.from({ length: 37 }, (_, i) => MAIN[i % MAIN.length])], sideDeck: [], extraDeck: [] };
// Three Wabokus; the rest of the deck is three of each.
const save = makeSave({ currentSetIndex: 0, collection: Object.fromEntries([WABOKU, ...MAIN].map((id) => [`${id}_LOB_Common`, 3])), savedDecks: [deck] });

const browser = await launchBrowser();
const page = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const shot = (n) => page.screenshot({ path: outPath(`duel-ask-phases-${n}-${phone ? "phone" : "desktop"}.png`) });
const btn = (name) => page.getByRole("button", { name, exact: true });
try {
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off", duelPrefs: JSON.stringify({ sound: false, chain: "phases", mat: "classic" }) });
    const start = async () => {
        await openBotsArena(page);
        await soloDuel(page);
        await page.waitForURL(/duel/, { timeout: 30000 });
        await throughPregame(page);
    };
    await start();

    // The menu shows the setting, and a tap steps it on (and round again).
    await btn("Duel menu").click();
    const setting = page.locator(".df-opt", { hasText: "Ask me to respond" });
    check((await setting.textContent())?.includes("also in Draw and Standby Phases"), `the menu shows the setting (${(await setting.textContent())?.slice(0, 80)})`);
    await shot("menu");
    await setting.click();
    check((await setting.textContent())?.includes("at every chance"), "a tap steps on to: at every chance");
    await setting.click();
    check((await setting.textContent())?.includes("when it matters"), "then: when it matters");
    await setting.click();
    check((await setting.textContent())?.includes("also in Draw and Standby Phases"), "then back to: also in Draw and Standby Phases");
    await btn("Back to the duel").click();

    // Set the Wabokus, end the turn, and say No to every question, noting each. (No Waboku drawn by
    // turn 8: a new duel.)
    let asked = [];
    const turn = async () => Number((await page.getByText(/^Turn d+/).first().textContent().catch(() => ""))?.match(/d+/)?.[0] ?? 0);
    const end = page.locator('[role="tab"][aria-label="End"]:not([disabled])');
    let shotTaken = false;
    for (let i = 0; i < 900 && asked.filter((a) => /^Your Standby/.test(a)).length === 0; i++) {
        await page.waitForTimeout(400);
        if (!asked.length && i % 20 === 19 && await turn() > 8) {
            console.log("  no Waboku Set by turn 8: a new duel");
            await start();
            asked = [];
            continue;
        }
        const t = await btn("No").count() ? await page.locator(".df-sheet").first().textContent() : null;
        if (t) {
            const q = t.match(/^(.*?\?)/)?.[1] ?? t;
            asked.push(q);
            if (!shotTaken) { await shot("asked"); shotTaken = true; }
            await btn("No").click().catch(() => {});
            // (The question stays up until the reply comes.)
            await page.locator(".df-sheet", { hasText: q }).first().waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
            continue;
        }
        const zone = page.locator(".df-zone.is-offered").first();
        if (await zone.count()) { await zone.click({ force: true }).catch(() => {}); continue; }
        // A hand over six at the end of the turn: discard.
        const discard = page.locator(".df-hand__card.is-glow").first();
        if (await page.getByText("Choose the card to discard").count() && await discard.count()) { await discard.dispatchEvent("click").catch(() => {}); continue; }
        const waboku = page.locator(`[aria-label="Card in hand ${WABOKU}"]`).first();
        if (await waboku.count() && await end.count()) {
            await waboku.click({ force: true }).catch(() => {});
            await page.waitForTimeout(400);
            const set = page.locator(".df-pop__btn", { hasText: /^Set$/ });
            if (await set.count()) { await set.click({ force: true }).catch(() => {}); continue; }
            await page.mouse.click(10, 450);
        }
        if (await end.count()) await end.click().catch(() => {});
    }
    await shot("end");
    console.log("asked:\n  " + asked.join("\n  "));
    const count = (re) => asked.filter((a) => re.test(a)).length;
    check(count(/Draw Phase\. Activate a card\?/) >= 1 && count(/^(?!Your).*Draw Phase\. Activate a card\?/) === 1, "the rival's Draw Phase asks, once");
    check(count(/^(?!Your).*Standby Phase\. Activate a card\?/) === 1, "the rival's Standby Phase asks, once");
    check(count(/^Your Draw Phase\. Activate a card\?/) === 1, "your own Draw Phase asks, once");
    check(count(/^Your Standby Phase\. Activate a card\?/) === 1, "your own Standby Phase asks");
    check(!asked.some((a) => /Main Phase|Battle Phase|End Phase/.test(a)), "no question in the other phases (as when it matters)");
} catch (e) {
    console.log("FAIL ", e.message);
    failures++;
    await shot("error");
}
check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
await browser.close();
process.exit(failures ? 1 : 0);
