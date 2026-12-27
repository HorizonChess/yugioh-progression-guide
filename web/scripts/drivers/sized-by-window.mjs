// Finds type and boxes sized by a container (cqi, cqw…) that have none around them: the browser then
// measures them by the whole window, so they come out huge on a wide screen. Opens each page at 2560,
// and the screens around a duel (rock-paper-scissors, the board, the result, side decking, a challenge).
//
//   node scripts/drivers/sized-by-window.mjs      (with the dev server and the API)
import { BASE, STORE_KEY, launchBrowser, makeSave, openBotsArena, outPath, practiceAgainstBot, seedStorage, throughPregame } from "./_lib.mjs";
import { rivalDuel } from "./_rival.mjs";

/** In the page: the rules in container units whose elements have no container above them. */
const findStray = () => {
    const out = {};
    const unit = /[\d.]cq(w|h|i|b|min|max)\b/;
    const under = (el, ok) => { for (let up = el.parentElement; up; up = up.parentElement) if (ok(getComputedStyle(up))) return true; return false; };
    // (board: the container a rule asks for by name; it applies only inside that one)
    const walk = (rules, board = "") => {
        for (const r of rules) {
            if (r.media && !matchMedia(r.media.mediaText).matches) continue;
            if (r.cssRules?.length) walk(r.cssRules, r.containerName || board);
            if (!r.selectorText || !unit.test(r.style?.cssText ?? "")) continue;
            const props = [...r.style].filter((p) => unit.test(r.style.getPropertyValue(p)));
            let els = [];
            try { els = [...document.querySelectorAll(r.selectorText.replace(/::?(before|after)/g, ""))]; } catch { continue; }
            for (const el of els) {
                if (!el.getClientRects().length || (board && !under(el, (c) => c.containerName.split(" ").includes(board)))) continue;
                if (!under(el, (c) => c.containerType !== "normal")) out[`${r.selectorText.slice(0, 70)} {${props.join(",") || "?"}}`] = getComputedStyle(el).fontSize;
            }
        }
    };
    for (const s of document.styleSheets) { try { walk(s.cssRules); } catch { /* another site's */ } }
    return out;
};

const browser = await launchBrowser();
const viewport = { width: 2560, height: 1300 };
const MAIN = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 89631139, 28279543, 9159938, 53375573, 36996508, 43500484, 40826495, 15025844], SIDE = [66788016, 66788016, 4206964];
const main = Array.from({ length: 40 }, (_, i) => MAIN[i % MAIN.length]);
let failures = 0;
const look = async (page, name) => {
    await page.waitForTimeout(700);
    const stray = Object.entries(await page.evaluate(findStray));
    if (stray.length) failures++;
    console.log(`${stray.length ? "FAIL" : "PASS"}  ${name}${stray.map(([k, v]) => `\n      ${k} → ${v}`).join("")}`);
    await page.screenshot({ path: outPath(`wide-${name.replace(/\W+/g, "-")}.png`) });
};
const seeded = async () => {
    const page = await browser.newPage({ viewport });
    const deck = { id: "d1", name: "Match", mainDeck: main, sideDeck: SIDE, extraDeck: [] };
    const save = makeSave({ currentSetIndex: 6, collection: Object.fromEntries([...MAIN, ...SIDE].map((id) => [`${id}_LOB_Common`, 3])), savedDecks: [deck] });
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
    return page;
};
const pages = ["", "menu", "timeline", "collection", "deck-builder", "bots-arena", "rewards", "packs", "record-match", "duel"].map((route) => async () => {
    const page = await seeded();
    await page.goto(`${BASE}/${route}${route ? "/" : ""}${route === "packs" ? "?set=6" : ""}`, { waitUntil: "load" });
    await page.waitForTimeout(3000);
    await look(page, `page ${route || "home"}`);
});
/** A match against the practice bot: its opening, the board, a lost game, side decking. */
const botMatch = async () => {
    const page = await seeded(), button = (name) => page.getByRole("button", { name, exact: true });
    await openBotsArena(page);
    await practiceAgainstBot(page);
    await page.getByText("Game 1 of 3").waitFor({ timeout: 30000 });
    await look(page, "duel opening");
    await throughPregame(page);
    await page.waitForTimeout(2500);
    await look(page, "duel board");
    await button("Duel menu").click();
    await look(page, "duel menu");
    await button("Surrender").click(); await button("Surrender").click();
    await button("On to game 2").waitFor({ timeout: 15000 });
    await look(page, "duel result");
    await button("On to game 2").click();
    await page.locator(".pg-part").first().waitFor({ timeout: 15000 });
    await look(page, "duel side decking");
};
/** Two friends: the launcher on its board, after a challenge as each of them sees it. */
const friends = async () => {
    const { you, rival, seriesId } = await rivalDuel(browser, { you: main, rival: main, viewport, challenge: false });
    rival.page = await rival.context.newPage();
    const me = await you.api("GET", "/api/auth/me");
    await you.page.goto(`${BASE}/favicon.ico`);
    await you.page.evaluate(([k, id]) => localStorage.setItem(k, id), [`activeSeriesId:${me.user?.id ?? me.id}`, seriesId]);
    const id = (await you.api("POST", `/api/series/${seriesId}/duels`, { deckId: "main", against: "rival" })).duel.id;
    await Promise.all([[you, "sent"], [rival, "received"]].map(async ([p, how]) => {
        await p.page.goto(`${BASE}/duel/?id=${id}`, { waitUntil: "load" });
        await p.page.locator(".df-waiting .dl-btn").first().waitFor({ timeout: 20000 });
        await look(p.page, `challenge ${how}`);
    }));
    await rival.api("POST", `/api/duels/${id}/decline`);
    await you.page.goto(`${BASE}/record-match/`, { waitUntil: "load" });
    await you.page.locator(".dl > .dl-btn").waitFor({ timeout: 20000 });
    await look(you.page, "launcher");
    const grown = await you.page.locator(".dl .dl-btn").first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    if (grown < 16) failures++;
    console.log(`${grown < 16 ? "FAIL" : "PASS"}  the launcher still grows with its board: its button's text is ${grown}px`);
};
// (ONLY=friends: just that part)
const parts = process.env.ONLY ? [{ botMatch, friends }[process.env.ONLY]] : [...pages, botMatch, friends];
for (const r of await Promise.allSettled(parts.map((f) => f()))) if (r.status === "rejected") { failures++; console.log(`FAIL  ${r.reason.message}`); }
await browser.close();
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
