// Pointing at things in a duel: the zone a card can go to lights its own card frame (never the square
// cell round it), and cards, piles and the next phase answer softly. Pictures: out/hover-*.png
//
//   node scripts/drivers/duel-hovers.mjs      (with the dev server and the API)
import { STORE_KEY, launchBrowser, makeSave, openBotsArena, outPath, seedStorage, soloDuel, throughPregame } from "./_lib.mjs";

const MAIN = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 89631139, 28279543, 9159938, 53375573, 36996508, 43500484, 40826495, 15025844];
const deck = { id: "d1", name: "Hovers", mainDeck: Array.from({ length: 40 }, (_, i) => MAIN[i % MAIN.length]), sideDeck: [], extraDeck: [] };
const save = makeSave({ currentSetIndex: 0, collection: Object.fromEntries(MAIN.map((id) => [`${id}_LOB_Common`, 3])), savedDecks: [deck] });
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok) failures++; };
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const shot = async (loc, name, pad = 60) => {
    await page.waitForTimeout(350);
    const b = await loc.boundingBox();
    await page.screenshot({ path: outPath(`hover-${name}.png`), clip: { x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), width: b.width + pad * 2, height: Math.min(b.height + pad * 2, 1080 - Math.max(0, b.y - pad)) } });
};
/** Moves the pointer onto the middle of it, as a hand would. */
const point = async (loc) => { const b = await loc.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 }); };
try {
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
    await openBotsArena(page);
    await point(page.locator(".op-tile").nth(3));
    await shot(page.locator(".op-tile").nth(3), "roster", 30);
    await soloDuel(page);
    await throughPregame(page);
    await page.waitForTimeout(3000);

    const pop = (name) => page.locator(".df-pop").getByRole("button", { name, exact: true });
    for (const card of await page.locator(".df-hand__card.is-glow").all()) {
        await card.click({ force: true });
        await page.waitForTimeout(300);
        const verb = (await pop("Normal Summon").count()) ? "Normal Summon" : (await pop("Set").count()) ? "Set" : null;
        if (verb) { await pop(verb).click(); break; }
        await card.click({ force: true });
    }
    const zone = page.locator(".df-zone.is-offered:not(.is-side)").nth(1);
    await zone.waitFor({ timeout: 5000 });
    await point(zone);
    await shot(zone, "zone");
    const z = await zone.evaluate((el) => {
        const f = getComputedStyle(el, "::before"), pick = getComputedStyle(el.querySelector(".df-zone__pick"));
        return { square: pick.backgroundColor, frame: f.borderTopColor, wide: parseFloat(f.width), cell: el.getBoundingClientRect().width };
    });
    check(z.square === "rgba(0, 0, 0, 0)", `the square cell shows nothing (${z.square})`);
    check(z.frame === "rgb(255, 233, 166)" && z.wide < z.cell, `the card's own frame lights up (${z.frame}, ${Math.round(z.wide)} of ${Math.round(z.cell)}px)`);
    await zone.locator(".df-zone__pick").click();
    await page.waitForTimeout(2500);

    const placed = page.locator(".df-mat--me .df-zone .df-card").first();
    await point(placed); await shot(placed, "field-card");
    check((await placed.locator(".df-card__turn img").first().evaluate((e) => getComputedStyle(e).filter)).includes("brightness"), "a card on the field answers");
    const pile = page.locator(".df-pile:not(:disabled)").last();
    if (await pile.count()) { await point(pile); await shot(pile, "pile"); } // (none can be opened on some first turns)
    const phase = page.locator(".df-phase.is-next").first();
    await point(phase); await shot(phase, "phase", 40);

    // A card in hand, pointed at by its very foot: it rises and stays risen.
    const card = page.locator(".df-hand__card").nth(1), b = await card.boundingBox();
    await page.mouse.move(b.x + b.width / 2, Math.min(b.y + b.height, 1080) - 4, { steps: 6 });
    const ys = [];
    for (let i = 0; i < 12; i++) { await page.waitForTimeout(60); ys.push((await card.boundingBox()).y); }
    check(Math.max(...ys.slice(4)) - Math.min(...ys.slice(4)) < 1 && ys.at(-1) < b.y - 5, `a hand card pointed at by its foot rises and stays (${(b.y - ys.at(-1)).toFixed(1)}px)`);
    await shot(card, "hand");
} catch (e) { check(false, e.message.split("\n")[0]); await page.screenshot({ path: outPath("hover-stuck.png") }); } finally { await browser.close(); }
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
