// The Bots Arena's decks to duel with, and the app's dropdown (components/ui/Dropdown.tsx): a guest
// with no deck borrows Yugi's or Kaiba's and starts a duel with it; beating a duelist lends their
// deck (seeded here in the guest's record), and Yugi says so. Then the dropdown elsewhere: the deck
// builder's card kind, by keys. Desktop and phone. Needs the dev server and the API.
//
//   APP_BASE=http://localhost:3107 node scripts/drivers/arena-decks.mjs
import { BASE, launchBrowser, makeSave, outPath, seedStorage, STORE_KEY } from "./_lib.mjs";

const store = () => JSON.stringify({ saves: [makeSave({ currentSetIndex: 0, savedDecks: [] })], activeSaveId: "test-save" });
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failures++; };
const browser = await launchBrowser();
for (const phone of [false, true]) {
    const where = phone ? "phone" : "desktop";
    const page = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await seedStorage(page, { [STORE_KEY]: store(), "ygo-pack-sound": "off", "ygo-guide": "off" });
    await page.goto(`${BASE}/bots-arena/`, { waitUntil: "networkidle" });
    await page.getByRole("radiogroup", { name: "Opponents" }).waitFor({ timeout: 20000 });
    // (A phone: the stage is behind a door, opened by picking someone.)
    await page.getByRole("radio", { name: "Practice Bot", exact: true }).dispatchEvent("click");
    const field = page.getByRole("combobox", { name: "Your deck" });
    await field.waitFor({ timeout: 10000 });
    await page.waitForTimeout(600);
    check(/Yami Yugi · Duelist Kingdom/.test((await field.textContent()) ?? ""), `${where}: with no deck of your own, Yugi's Duelist Kingdom deck is offered (${(await field.textContent())?.trim()})`);

    await field.click();
    const list = page.getByRole("listbox", { name: "Your deck" });
    await list.waitFor({ timeout: 5000 });
    const rows = await list.getByRole("option").evaluateAll((els) => els.map((e) => `${e.textContent}${e.getAttribute("aria-disabled") ? " [locked]" : ""}`));
    console.log(rows.map((r) => `    ${r}`).join("\n"));
    check(rows.length === 3 && /Yami Yugi/.test(rows[0]) && /Seto Kaiba · Duelist Kingdom/.test(rows[1]) && /Beat a duelist.*\[locked\]/.test(rows[2]), `${where}: the list has Yugi's and Kaiba's, and says how the others are won`);
    const box = await list.boundingBox(), vp = page.viewportSize();
    check(!!box && box.x >= 0 && box.y >= 0 && box.x + box.width <= vp.width && box.y + box.height <= vp.height, `${where}: the list is on the screen`);
    await page.waitForTimeout(300);
    await page.screenshot({ path: outPath(`arena-decks-${where}.png`) });
    // The locked row can't be picked; Kaiba's can.
    await list.getByRole("option").nth(2).click({ force: true });
    check(await list.isVisible(), `${where}: a locked row doesn't pick`);
    await list.getByRole("option", { name: /Seto Kaiba/ }).click();
    check(/Seto Kaiba/.test((await field.textContent()) ?? "") && !(await list.isVisible().catch(() => false)), `${where}: picking Kaiba's shuts the list and shows it`);

    // A duel with it starts (a single game, to end it quickly).
    await page.getByRole("radio", { name: "Single game" }).dispatchEvent("click");
    await page.getByRole("button", { name: /^Duel the bot/ }).dispatchEvent("click");
    await page.waitForURL(/\/duel\/?\?/, { timeout: 30000 }).catch(() => undefined);
    check(/\/duel\/?\?/.test(page.url()), `${where}: the duel starts with the borrowed deck (${page.url().replace(BASE, "").slice(0, 30)})`);

    // Back with a win over Joey in his Battle City deck on the record: his deck is lent, and Yugi says so.
    await page.evaluate(() => {
        localStorage.setItem("guestDuelTokens", "{}");
        localStorage.setItem("ygo-guide", "on");
        localStorage.setItem("ygo-guide-welcomed", "all");
        localStorage.setItem("ygo-arena-record-seen", JSON.stringify({}));
        localStorage.setItem("ygo-arena-decks-seen", JSON.stringify([]));
        localStorage.setItem("ygo-bot-record", JSON.stringify({ record: { joey: { won: 1, lost: 0, drawn: 0 } }, counted: [], beaten: ["joey:bc"] }));
        sessionStorage.clear();
    });
    await page.goto(`${BASE}/bots-arena/`, { waitUntil: "networkidle" });
    await page.getByRole("radiogroup", { name: "Opponents" }).waitFor({ timeout: 20000 });
    const lines = [];
    for (let i = 0; i < 14; i++) {
        const text = await page.locator(".guide--on [role=status]").textContent({ timeout: 6000 }).catch(() => null);
        if (!text) break;
        if (!lines.includes(text)) lines.push(text);
        await page.waitForTimeout(600 + text.length * 24);
        if (/deck/.test(text) && /Joey/.test(text)) await page.screenshot({ path: outPath(`arena-decks-lent-${where}.png`) });
        await page.locator(".guide--on .guide__tablet").click({ timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(800);
    }
    console.log(lines.map((l) => `    ${l}`).join("\n"));
    check(lines.some((l) => /Joey Wheeler's deck/.test(l)), `${where}: Yugi says Joey's deck is yours to borrow`);
    await page.getByRole("radio", { name: "Practice Bot", exact: true }).dispatchEvent("click");
    await field.click();
    const after = await list.getByRole("option").allTextContents();
    check(after.some((r) => /Joey Wheeler · Battle City/.test(r)), `${where}: and it's in the list`);
    await page.keyboard.press("Escape");

    // The same dropdown in the deck builder, by keys alone.
    await page.evaluate(() => localStorage.setItem("ygo-guide", "off"));
    await page.goto(`${BASE}/deck-builder/`, { waitUntil: "networkidle" });
    const kind = page.getByRole("combobox", { name: "Card kind" }).first();
    if (await kind.isVisible().catch(() => false)) {
        const before = (await kind.textContent())?.trim();
        await kind.focus();
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("ArrowDown");
        await page.waitForTimeout(300);
        await page.screenshot({ path: outPath(`dropdown-builder-${where}.png`) });
        await page.keyboard.press("Enter");
        const now = (await kind.textContent())?.trim();
        check(before !== now && !(await page.getByRole("listbox", { name: "Card kind" }).isVisible().catch(() => false)), `${where}: the deck builder's card kind changes by keys (${before} → ${now})`);
    } else console.log(`    (${where}: the deck builder's filters aren't on screen here)`);
    check(!errors.filter((e) => !/import statement/.test(e)).length, `${where}: no page errors${errors.length ? ` (${errors[0]})` : ""}`);
    await page.close();
}
await browser.close();
process.exit(failures ? 1 : 0);
