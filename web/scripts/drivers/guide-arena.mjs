// Yugi in the Bots Arena: his welcome the first time, a word on whoever is picked, his reaction
// to a practice match just finished (the record moved), and the way to the deck builder when
// there's no deck. Desktop and phone. Needs the dev server (a guest's record is kept in the
// browser, so no duel is played).
//
//   APP_BASE=http://localhost:3107 node scripts/drivers/guide-arena.mjs
import { BASE, launchBrowser, makeSave, outPath, seedStorage, STORE_KEY } from "./_lib.mjs";

const MON = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 89631139, 28279543, 9159938, 53375573, 36996508, 43500484, 40826495, 15025844];
const deck = { id: "d1", name: "M", mainDeck: Array.from({ length: 40 }, (_, i) => MON[i % MON.length]), sideDeck: [], extraDeck: [] };
const store = (decks) => JSON.stringify({ saves: [makeSave({ currentSetIndex: 0, savedDecks: decks })], activeSaveId: "test-save" });
const said = (page) => page.locator(".guide--on [role=status]").textContent({ timeout: 8000 }).catch(() => null);
/** Taps through whatever he's saying, returning each line. */
async function conversation(page) {
    const lines = [];
    for (let i = 0; i < 6; i++) {
        const text = await said(page);
        if (!text || lines.includes(text)) break;
        lines.push(text);
        // Typed out (the whole line is on the tablet either way), then one tap moves on.
        await page.waitForTimeout(700 + text.length * 24);
        await page.locator(".guide--on .guide__tablet").click({ timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(900);
    }
    return lines;
}

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failures++; };
const browser = await launchBrowser();
for (const phone of [false, true]) {
    const where = phone ? "phone" : "desktop";
    const page = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
    await seedStorage(page, { [STORE_KEY]: store([deck]), "ygo-pack-sound": "off" });
    await page.goto(`${BASE}/bots-arena/`, { waitUntil: "networkidle" });
    await page.getByRole("radiogroup", { name: "Opponents" }).waitFor({ timeout: 15000 });
    await page.waitForTimeout(2500);
    await page.screenshot({ path: outPath(`guide-arena-welcome-${where}.png`) });
    const welcome = await conversation(page);
    console.log(welcome.map((l) => `    ${l}`).join("\n"));
    check(welcome.length === 3 && /Bots Arena/.test(welcome[0]), `${where}: the welcome, three lines`);

    await page.getByRole("radio", { name: "Joey Wheeler", exact: true }).click();
    const joey = await said(page);
    await page.waitForTimeout(3500);
    await page.screenshot({ path: outPath(`guide-arena-meet-${where}.png`) });
    console.log(`    ${joey}`);
    check(/Joey/.test(joey ?? ""), `${where}: a word on Joey when he's picked`);

    // A match against Joey finished: the record moved by one loss, the second in a row.
    await page.evaluate(() => {
        localStorage.setItem("ygo-arena-record-seen", JSON.stringify({ joey: { won: 0, lost: 1, drawn: 0 } }));
        localStorage.setItem("ygo-bot-record", JSON.stringify({ record: { joey: { won: 0, lost: 2, drawn: 0 } }, counted: [] }));
        sessionStorage.clear();
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(2500);
    await page.screenshot({ path: outPath(`guide-arena-lost-${where}.png`) });
    const lost = await conversation(page);
    console.log(lost.map((l) => `    ${l}`).join("\n"));
    check(lost.length === 2 && /Joey/.test(lost[0]) && /Mai/.test(lost[1]), `${where}: his word on the loss, then the way down the roster`);

    // No deck: the way to the deck builder.
    await seedStorage(page, { [STORE_KEY]: store([]), "ygo-welcome-done": JSON.stringify(["bots-arena", "hello"]) });
    await page.goto(`${BASE}/bots-arena/`, { waitUntil: "networkidle" });
    const go = page.locator(".guide__go");
    await go.waitFor({ timeout: 8000 }).catch(() => {});
    await page.screenshot({ path: outPath(`guide-arena-nodeck-${where}.png`) });
    check((await go.count()) === 1 && /deck/i.test((await said(page)) ?? ""), `${where}: no deck, and a button to the deck builder`);
    if (await go.count()) {
        await go.click();
        await page.waitForURL(/deck-builder/, { timeout: 15000 }).catch(() => {});
        check(/deck-builder/.test(page.url()), `${where}: the button leads to the deck builder`);
    }
    await page.close();
}
await browser.close();
process.exit(failures ? 1 : 0);
