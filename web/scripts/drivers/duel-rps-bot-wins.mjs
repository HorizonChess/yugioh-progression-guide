// When the bot wins rock-paper-scissors (it chooses at once, so your throw starts the game), its
// showdown plays straight after your throw: before the decks are shuffled and dealt, with no board
// under it. The game opens when you close it with Duel!, the board doesn't play it again, and the
// duel goes on.
//
//   API_BASE=http://localhost:4000 APP_BASE=http://localhost:3107 node web/scripts/drivers/duel-rps-bot-wins.mjs   (PHONE=1 for a phone)
import { launchBrowser, makeSave, outPath, seedStorage, STORE_KEY, practiceAgainstBot, openBotsArena } from "./_lib.mjs";
const MON = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 89631139, 28279543, 9159938, 53375573, 36996508, 43500484, 40826495, 15025844];
const main = Array.from({ length: 40 }, (_, i) => MON[i % MON.length]);
const deck = { id: "d1", name: "M", mainDeck: main, sideDeck: [], extraDeck: [] };
const save = makeSave({ currentSetIndex: 0, collection: Object.fromEntries(MON.map((id) => [id + "_LOB_Common", 3])), savedDecks: [deck] });
const phone = process.env.PHONE === "1";
const browser = await launchBrowser();
const page = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
const turn = async () => (await page.locator(".df-phases").count()) ? await page.evaluate(() => document.body.innerText.match(/Turn \d+[^\n]*\n?[^\n]*/)?.[0]?.replace(/\n/g, " ")) : null;
const oppCards = () => page.evaluate(() => document.querySelectorAll('[aria-label^="card "], [aria-label="Set card"]').length);
/** What's on screen: the showdown, the board, the shuffling message. */
const screen = () => page.evaluate(() => ({
    showdown: !!document.querySelector(".df-rps"),
    board: !!document.querySelector(".df-phases"),
    shuffling: /Shuffling the decks/.test(document.body.innerText),
    text: document.querySelector(".df-rps")?.innerText.replace(/\s+/g, " ") ?? "",
}));
let failures = 0;
const check = (ok, l) => { console.log(`${ok ? "PASS" : "FAIL"}  ${l}`); if (!ok) failures++; };
try {
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
    // Throw Rock until the bot wins (a new match each time you win); watch every step after the throw.
    let lost = null, seen = [];
    for (let attempt = 0; attempt < 12 && !lost; attempt++) {
        await openBotsArena(page);
        await practiceAgainstBot(page);
        await page.waitForURL(/duel/, { timeout: 30000 });
        for (let i = 0; i < 200; i++) {
            if (await page.getByRole("button", { name: "Go first", exact: true }).count()) break;
            const s = await screen();
            seen.push(s);
            if (s.showdown) { lost = s; break; }
            if (s.board) { lost = s; break; }
            const rock = page.getByRole("button", { name: "Rock", exact: true });
            if (await rock.count()) { seen = []; await rock.click({ timeout: 2000 }).catch(() => {}); }
            await page.waitForTimeout(100);
        }
    }
    if (!lost) throw new Error("the bot never won");
    check(lost.showdown && !lost.board, "the bot won: its showdown is the first thing after your throw, with no board under it");
    check(!seen.some((s) => s.shuffling || s.board), "nothing was shuffled or dealt before it");
    check(/Practice Bot chose to go first/.test(lost.text), `it says who goes first ("${lost.text.slice(0, 80)}")`);
    await page.waitForTimeout(4000);
    const still = await screen();
    check(still.showdown && !still.board, "it waits for you: still up, and still no board, 4s later");
    await page.screenshot({ path: outPath(`rps-lost-${phone ? "phone" : "desk"}.png`) });

    await page.getByRole("button", { name: "Duel!" }).click();
    await page.locator(".df-phases").waitFor({ timeout: 30000 });
    await page.waitForTimeout(2500);
    check(!(await screen()).showdown, "Duel! opens the board, and the board doesn't play the showdown again");
    const t1 = await turn(), c1 = await oppCards();
    await page.waitForTimeout(6000);
    const t2 = await turn(), c2 = await oppCards();
    console.log({ t1, c1, t2, c2 });
    check(t2 !== t1 || c2 !== c1, "the duel goes on (the bot plays its first turn)");
    await page.screenshot({ path: outPath(`rps-after-${phone ? "phone" : "desk"}.png`) });
} finally { await browser.close(); }
process.exit(failures ? 1 : 0);
