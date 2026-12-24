// The Ban a Card search, with its answer slow to come: clearing the box, or typing another name, drops
// the search still on its way, so old results never come back over the new.
//
//   node scripts/drivers/ban-search-race.mjs      (with the dev server and the API)
import { launchSeeded, makeSave, reward } from "./_lib.mjs";

const { browser, page } = await launchSeeded(makeSave({ collection: {}, rewards: [reward({ prizeId: "ban" })] }));
let failures = 0;
const check = (ok, label) => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
    if (!ok) failures++;
};
let slowed = 0;
await page.route(/fname=/, async (route) => {
    if (/fname=dark/i.test(route.request().url())) {
        slowed++;
        await new Promise((r) => setTimeout(r, 1500));
    }
    await route.continue().catch(() => {});
});
await page.evaluate(() => localStorage.setItem("ygo-guide", "off"));
await page.reload({ waitUntil: "networkidle" });
await page.getByRole("button", { name: /Ban a Card/ }).first().click();
const box = page.getByPlaceholder("Search a card name");
await box.waitFor({ timeout: 8000 });
const names = () => page.locator("[role=dialog] img[alt], .rite img").count();

await box.fill("dark magician");
await page.waitForTimeout(700);
await box.fill("");
await page.waitForTimeout(2600);
check(slowed === 1, `the slow search was on its way when the box was cleared (${slowed})`);
check(await page.getByText("Type at least 2 letters of a card's name.").isVisible(), "a cleared box stays empty");
await box.fill("kuriboh");
await page.waitForTimeout(3000);
check((await names()) > 0 && !(await page.getByText("No card by that name.").isVisible()), `a search still finds cards (${await names()})`);
await browser.close();
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
