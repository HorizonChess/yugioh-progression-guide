// The card data comes with the site itself: the campaign, packs, collection, deck builder and a set's
// chapter show their cards without asking the server for any (only the name search still does).
// And no set's name on the campaign runs into the next one's, or is cut off below.
// For the Cloudflare build (wrangler dev, or the live site):
//
//   APP_BASE=http://localhost:8787 node scripts/drivers/card-files.mjs

import { BASE, STORE_KEY, launchBrowser, makeSave, outPath, seedStorage } from "./_lib.mjs";

let failures = 0;
const check = (ok, label) => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); };
const MON = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 89631139, 28279543];
const save = makeSave({ currentSetIndex: 3, collection: Object.fromEntries(MON.map((id) => [`${id}_LOB_Common`, 3])), savedDecks: [] });
const browser = await launchBrowser();
const open = async (viewport) => {
    const page = await browser.newPage({ viewport });
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
    return page;
};
try {
    const page = await open({ width: 1440, height: 900 });
    const asked = [], files = new Map();
    page.on("request", (r) => { if (/\/api\/cards|ygoprodeck/.test(r.url())) asked.push(r.url()); });
    page.on("response", (r) => { if (r.url().includes("/card-data/")) files.set(r.url().split("/").pop(), r.status()); });
    for (const [path, name] of [["/collection/", "collection"], ["/deck-builder/", "deck builder"], ["/packs/?set=3", "packs"]]) {
        await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
        await page.waitForTimeout(800);
        if (name !== "packs") check((await page.locator('img[src*="/store/cards/"]').count()) >= MON.length, `${name}: the cards are there`);
        await page.screenshot({ path: outPath(`card-files-${name.replace(" ", "-")}.png`) });
    }
    check(files.size > 0 && [...files.values()].every((s) => s === 200 || s === 304), `read from the site's files: ${[...files.keys()].join(", ")}`);
    check(asked.length === 0, `the server wasn't asked for card data ${asked.join(" ")}`);

    for (const [width, height] of [[1280, 720], [1366, 768], [1440, 900], [1920, 1080]]) {
        const p = await open({ width, height });
        await p.goto(`${BASE}/timeline/`, { waitUntil: "networkidle" });
        const bad = await p.evaluate(() => {
            const names = [...document.querySelectorAll(".timeline-node__caption")], out = [];
            const floor = document.querySelector(".timeline-carousel").getBoundingClientRect().bottom;
            names.forEach((n, i) => {
                const a = n.getBoundingClientRect(), b = names[i + 1]?.getBoundingClientRect();
                if (a.bottom > floor + 1) out.push(`${n.innerText.split("\n")[0]} is cut off by ${Math.round(a.bottom - floor)}`);
                if (b && a.right > b.left) out.push(`${n.innerText.split("\n")[0]} runs into the next by ${Math.round(a.right - b.left)}`);
            });
            return out;
        });
        check(bad.length === 0, `${width}x${height}: every set's name has its own room ${bad.slice(0, 6).join("; ")}`);
        await p.screenshot({ path: outPath(`card-files-timeline-${width}.png`) });
        await p.close();
    }
} finally {
    await browser.close();
}
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
