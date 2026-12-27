// The hand stays evenly spread, and a card on the move stays above everything it passes: turns of a
// match against the practice bot, cards picked up, put back and played, watched frame by frame.
//
//   MAT=obsidian TURNS=2 node scripts/drivers/duel-hand-layers.mjs      (with the dev server and the API)
import { STORE_KEY, launchBrowser, makeSave, openBotsArena, outPath, practiceAgainstBot, seedStorage, throughPregame } from "./_lib.mjs";

const MAIN = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 89631139, 28279543, 9159938, 53375573, 36996508, 43500484, 40826495, 15025844];
const deck = { id: "d1", name: "Hand", mainDeck: Array.from({ length: 40 }, (_, i) => MAIN[i % MAIN.length]), sideDeck: [], extraDeck: [] };
const save = makeSave({ currentSetIndex: 0, collection: Object.fromEntries(MAIN.map((id) => [`${id}_LOB_Common`, 3])), savedDecks: [deck] });
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok) failures++; };
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1920, height: 1000 } });
const started = Date.now();
/** The middles of the hand's cards, left to right, as laid out and as drawn. */
const spread = async (what) => {
    await page.waitForTimeout(900);
    await page.mouse.move(5, 500);
    await page.waitForTimeout(300);
    const cards = await page.evaluate(() => [...document.querySelectorAll(".df-hand__card")].map((e) => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, cls: e.className, t: e.getAttribute("style"), m: getComputedStyle(e).marginLeft }; }));
    const gaps = cards.slice(1).map((c, i) => c.x - cards[i].x), off = gaps.length ? Math.max(...gaps) - Math.min(...gaps) : 0;
    check(off < 4, `${what}: ${cards.length} cards, gaps ${gaps.map(Math.round).join(" ")}`);
    if (off >= 4) { console.log(cards.map((c) => `      ${c.cls} | ${c.m} | ${c.t}`).join("\n")); await page.screenshot({ path: outPath(`hand-${what.replace(/\W+/g, "-")}.png`) }); }
};
// Every frame, each moving card: is it the thing on top at its own middle?
await page.addInitScript(() => {
    window.__under = [];
    const last = new Map();
    const tick = () => {
        for (const e of document.querySelectorAll("[data-uid]")) {
            const b = e.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2, p = last.get(e.dataset.uid);
            last.set(e.dataset.uid, { x, y });
            if (!p || Math.hypot(x - p.x, y - p.y) < 4 || e.closest(".df-rival-hand")) continue;
            for (const o of document.querySelectorAll("[data-uid], .df-pile")) {
                if (e.closest(".df-hand") && (o.dataset.flying || o.querySelector("[data-flying]"))) continue; // (the hand closing up passes under the card played)
                if (o === e || o.contains(e) || e.contains(o) || (e.closest(".df-hand") && o.closest(".df-hand"))) continue; // (cards in hand overlap in order)
                const c = o.getBoundingClientRect(), l = Math.max(b.left, c.left), r = Math.min(b.right, c.right), t = Math.max(b.top, c.top), d = Math.min(b.bottom, c.bottom);
                if (r - l < 12 || d - t < 12) continue;
                const kids = [...e.querySelectorAll("*"), ...o.querySelectorAll("*"), e, o], was = kids.map((k) => k.style.pointerEvents);
                kids.forEach((k) => { k.style.pointerEvents = "auto"; });
                const top = document.elementFromPoint((l + r) / 2, (t + d) / 2);
                kids.forEach((k, i) => { k.style.pointerEvents = was[i]; });
                if (top && o.contains(top) && !e.contains(top)) window.__under.push(`${e.className.split(" ")[0]} in ${e.closest(".df-zone, .df-hand, .df-pile")?.className.slice(0, 32)} (z ${getComputedStyle(e).zIndex}${e.dataset.flying ? ", marked" : ""}) under ${o.className.split(" ").slice(0, 4).join(".")} (z ${getComputedStyle(o).zIndex}) in ${o.closest(".df-zone, .df-hand, .df-pile")?.className.slice(0, 32)}`);
            }
        }
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
});
const TURNS = Number(process.env.TURNS ?? 4);
const button = (name) => page.getByRole("button", { name, exact: true });
const pop = (name) => page.locator(".df-pop").getByRole("button", { name, exact: true });
const play = async (verb) => {
    for (const card of await page.locator(".df-hand__card.is-glow").all()) {
        await card.click({ force: true, timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(250);
        if (await pop(verb).count()) {
            await pop(verb).click();
            const zone = page.locator(".df-zone__pick").nth(2);
            await zone.waitFor({ timeout: 2500 }).then(() => zone.click({ force: true })).catch(() => {});
            return true;
        }
        await page.keyboard.press("Escape"); await card.click({ force: true, timeout: 1500 }).catch(() => {});
    }
    return false;
};
try {
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off", duelPrefs: JSON.stringify({ mat: process.env.MAT ?? "classic" }) });
    await openBotsArena(page);
    await practiceAgainstBot(page);
    await throughPregame(page);
    await page.waitForTimeout(2500);
    for (let turn = 1; turn <= TURNS && Date.now() - started < 60_000; turn++) {
        await page.locator(".df-hand__card.is-glow").first().waitFor({ timeout: 25_000 });
        await spread(`turn ${turn}, drawn`);
        for (const card of [page.locator(".df-hand__card").last(), page.locator(".df-hand__card").nth(1)]) { await card.click({ force: true }); await page.waitForTimeout(260); await card.click({ force: true }); }
        await spread(`turn ${turn}, picked up and put back`);
        if (await play("Set")) await spread(`turn ${turn}, a card Set`);
        const end = page.locator('[role="tab"][aria-label="End"]:not([disabled])');
        await end.click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(1500);
        for (let i = 0; i < 60 && !(await page.locator(".df-hand__card.is-glow").count()) && Date.now() - started < 75_000; i++) {
            for (const n of ["Pass", "No", "Don't", "Got it"]) if (await button(n).count()) await button(n).first().click({ timeout: 800 }).catch(() => {});
            await page.waitForTimeout(400);
        }
    }
} catch (e) { check(false, e.message.split("\n")[0]); await page.screenshot({ path: outPath("hand-stuck.png") }); }
const under = await page.evaluate(() => window.__under), kinds = {};
for (const u of under) kinds[u] = (kinds[u] ?? 0) + 1;
check(!under.length, `a moving card is never under another (${under.length} frames)`);
for (const [k, n] of Object.entries(kinds)) console.log(`      ${n}× ${k}`);
await browser.close();
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
