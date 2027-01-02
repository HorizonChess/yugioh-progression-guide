// Pictures of every prize's relic on the rewards altar, for looking at the art:
// each prize on the altar (desktop), the altar and the chronicle on a phone, and
// one relic mid-opening.
//
//   node scripts/drivers/rewards-relics.mjs [label]
//
// Writes scripts/drivers/out/relics-<label>-*.png (label defaults to "now").

import { launchSeeded, makeSave, reward, outPath } from "./_lib.mjs";

const label = process.argv[2] ?? "now";
const PRIZES = [
    "tournament-packs", "pity-packs", "wildcard-common", "wildcard-rare", "wildcard-super", "wildcard-ultra",
    "wildcard-ultimate-secret", "wildcard-starlight", "ban", "unban", "snatch-steal", "redoer-ticket",
];

const save = makeSave({
    rewards: [
        ...PRIZES.map((prizeId, i) => reward({ id: `rw-${i}`, prizeId })),
        // Claimed pack rewards show their relic as a medal on the chronicle.
        ...["tournament-packs", "pity-packs"].map((prizeId, i) =>
            reward({ id: `rw-c${i}`, prizeId, status: "claimed", claimedDate: new Date().toISOString(), grantedCardIds: [1, 2, 3] })),
    ],
});

const shoot = async (viewport, name) => {
    const { browser, page, errors } = await launchSeeded(save, { viewport });
    await page.waitForSelector(".rw-holder");
    // Stills: the float and the glow hold, so two runs can be compared.
    await page.addStyleTag({ content: ".rw-holder .rw-relic, .rw-pool, .rw-altar::after { animation: none !important; }" });
    const stage = page.locator(".rw-stage");
    const queue = page.locator(".rw-queue button");
    if (name === "desktop") {
        for (let i = 0; i < PRIZES.length; i++) {
            await queue.nth(i).evaluate((el) => el.click()); // (Yugi's welcome may lie over the row)
            await page.waitForTimeout(700);
            const name = (await queue.nth(i).getAttribute("aria-label")).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
            await stage.screenshot({ path: outPath(`relics-${label}-${String(i).padStart(2, "0")}-${name}.png`) });
        }
        // Mid-opening: a chest's lid on its way up.
        await page.getByRole("button", { name: "3 Tournament Packs" }).evaluate((el) => el.click());
        await page.waitForTimeout(900);
        await page.getByRole("button", { name: "Open 3 Packs" }).click();
        await page.waitForTimeout(420);
        await stage.screenshot({ path: outPath(`relics-${label}-opening.png`) });
        await page.waitForTimeout(1500);
    }
    await page.goto(page.url(), { waitUntil: "networkidle" });
    await page.waitForSelector(".rw-holder");
    await page.waitForTimeout(800);
    // (Packs still being opened are open again after a reload.)
    if (await page.locator(".rite").count()) { await page.keyboard.press("Escape"); await page.locator(".rite").waitFor({ state: "detached" }); }
    await page.screenshot({ path: outPath(`relics-${label}-${name}-altar.png`) });
    await page.getByRole("tab", { name: /Chronicle/ }).click();
    await page.waitForTimeout(900);
    await page.screenshot({ path: outPath(`relics-${label}-${name}-chronicle.png`) });
    console.log(name, "errors:", JSON.stringify(errors.slice(-5)));
    await browser.close();
};

await shoot({ width: 1440, height: 950 }, "desktop");
await shoot({ width: 390, height: 844 }, "phone");
