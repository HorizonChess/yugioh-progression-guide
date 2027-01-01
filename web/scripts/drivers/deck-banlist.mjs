// The deck builder and the banlist of the set the run is at: one copy of a limited or forbidden card, its number on the card.
//
//   node scripts/drivers/deck-banlist.mjs   (PHONE=1 for a phone)

import { BASE, launchBrowser, makeSave, outPath, seedStorage, STORE_KEY } from "./_lib.mjs";

const phone = !!process.env.PHONE;
const IDS = [55144522, 53129443, 46986414, 26202165, 71413901, 12580477, 91152256];
const save = makeSave({ currentSetIndex: 18, collection: Object.fromEntries(IDS.map((id) => [`${id}_LOB_Common`, 3])) });
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok) failures++; };

const browser = await launchBrowser();
const page = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1440, height: 900 } });
page.on("pageerror", (e) => console.log("pageerror:", e.message));
await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
await page.goto(`${BASE}/deck-builder/`, { waitUntil: "domcontentloaded" });
await page.locator(".db-limit").first().waitFor({ timeout: 25000 });
if (phone) {
    const add = page.getByRole("button", { name: "Add Pot of Greed" });
    await add.click();
    await page.waitForTimeout(400);
    check((await add.count()) === 0, "after one Pot of Greed, there's no + for a second");
    check((await page.getByRole("button", { name: "Add Dark Magician" }).count()) === 1, "Dark Magician can still be added");
} else {
    const pot = page.locator('.db-results img[alt="Pot of Greed"]'), dm = page.locator('.db-results img[alt="Dark Magician"]');
    const inMain = (n) => page.locator(`.grid-cols-10 img[alt="${n}"]`).count();
    for (let i = 0; i < 3; i++) await dm.dblclick();
    check((await inMain("Dark Magician")) === 3, "three Dark Magicians go in");
    await pot.dblclick();
    await pot.dblclick();
    await page.waitForTimeout(400);
    check((await inMain("Pot of Greed")) === 1, "only one Pot of Greed goes in");
    check(await page.getByText("The banlist of this set allows one copy of this card.").isVisible(), "and it says why");
}
await page.screenshot({ path: outPath(`deck-banlist${phone ? "-phone" : ""}.png`) });
await browser.close();
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
