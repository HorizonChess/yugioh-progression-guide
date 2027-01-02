// The Rewards page on phones: how far it scrolls (an altar with one prize, with several, and bare), and what takes the height.
//   node scripts/drivers/rewards-fits.mjs
import { BASE, launchBrowser, makeSave, outPath, reward, seedStorage, STORE_KEY } from "./_lib.mjs";
const kinds = { bare: [], one: ["tournament-packs"], many: ["tournament-packs", "pity-packs", "wildcard-rare", "ban"] };
let failures = 0;
const browser = await launchBrowser();
await Promise.all([[360, 694], [384, 740], [412, 795]].map(async ([width, height]) => {
    for (const [name, prizes] of Object.entries(kinds)) {
        const save = makeSave({ rewards: prizes.map((prizeId, i) => reward({ id: `rw-${i}`, prizeId })) });
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
        await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
        await page.goto(`${BASE}/rewards/`, { waitUntil: "domcontentloaded" });
        await page.locator(".rw-stage").waitFor({ timeout: 25000 });
        await page.waitForTimeout(1200);
        const m = await page.evaluate(() => {
            let s = document.querySelector(".rw");
            while (s && !/auto|scroll/.test(getComputedStyle(s).overflowY)) s = s.parentElement;
            s ??= document.scrollingElement;
            const parts = [...document.querySelector(".rw").children].map((c) => `${c.className.split(" ")[0]} ${Math.round(c.getBoundingClientRect().height)}`);
            const last = document.querySelector(".rw").lastElementChild.getBoundingClientRect(), box = s.getBoundingClientRect();
            return { scrolls: s.scrollHeight - s.clientHeight, room: s.clientHeight, content: Math.round(last.bottom - box.top + s.scrollTop), parts: parts.join(", "), by: s.className.slice(0, 40) };
        });
        if (m.scrolls > 0) failures++;
        console.log(`${m.scrolls > 0 ? "FAIL" : "PASS"}  ${width}x${height} ${name}: scrolls ${m.scrolls}, room ${m.room}, content ends ${m.content} [${m.parts}] in ${m.by}`);
        // Each prize in turn: their words take one to three lines.
        for (let i = 1; i < prizes.length; i++) {
            await page.locator(".rw-queue button").nth(i).click();
            await page.waitForTimeout(600);
            const over = await page.evaluate(() => { const s = document.querySelector(".rw").parentElement; return s.scrollHeight - s.clientHeight; });
            if (over > 0) failures++;
            console.log(`${over > 0 ? "FAIL" : "PASS"}  ${width}x${height} ${prizes[i]}: scrolls ${over}, relic ${Math.round((await page.locator(".rw-holder").boundingBox()).width)}`);
        }
        await page.screenshot({ path: outPath(`rewards-fits-${width}-${name}.png`) });
        await page.close();
    }
}));
await browser.close();
process.exit(failures ? 1 : 0);
