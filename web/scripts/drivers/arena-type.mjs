// The Bots Arena panel's type on every desktop width, up to 4K: its texts stay in proportion to one
// another (no small print larger than the opponent's name, nothing spilling out of the panel).
//
//   node scripts/drivers/arena-type.mjs      (with the dev server and the API)
import { BASE, STORE_KEY, launchBrowser, makeSave, outPath, seedStorage } from "./_lib.mjs";

const browser = await launchBrowser();
let failures = 0;
await Promise.all([[412, 800], [1024, 768], [1440, 900], [1920, 1080], [2560, 1440], [3840, 2160]].map(async ([width, height]) => {
    const page = await browser.newPage({ viewport: { width, height }, ...(width < 768 ? { isMobile: true, hasTouch: true } : {}) });
    const save = makeSave({ collection: {}, currentSetIndex: 6 });
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
    await page.goto(`${BASE}/bots-arena/`, { waitUntil: "networkidle" });
    await page.locator(".op-tile").first().waitFor({ timeout: 20000 });
    await page.getByRole("radio", { name: "Yugi Muto", exact: true }).click();
    await page.waitForTimeout(900);
    const r = await page.evaluate(() => {
        const side = document.querySelector(".op-side"), box = side.getBoundingClientRect(), px = (q) => { const e = side.querySelector(q); return e ? parseFloat(getComputedStyle(e).fontSize) : null; };
        const wide = [...side.querySelectorAll("button, p, small, span, b")].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.right > box.right + 1 || b.left < box.left - 1); }).length;
        return { panel: Math.round(box.width), name: px(".op-name"), blurb: px(".op-blurb"), chip: px(".op-chip"), credit: px(".op-credit"), label: px(".dl-deck"), pick: px(".dd"), note: px(".dl-note"), duel: px(".dl-btn--main"), tile: parseFloat(getComputedStyle(document.querySelector(".op-tile__name")).fontSize), wide, scroll: side.scrollHeight - side.clientHeight };
    });
    const ok = r.note <= r.blurb && r.label <= r.blurb && r.pick <= r.name && r.duel <= r.name && r.duel <= r.blurb * 1.6 && !r.wide;
    if (!ok) failures++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${width}: ${JSON.stringify(r)}`);
    await page.screenshot({ path: outPath(`arena-type-${width}.png`) });
    // Someone with less to say: the button has no hole above it, and the portrait fills its frame.
    await page.getByRole("radio", { name: /^T.a / }).first().click();
    await page.waitForTimeout(600);
    const g = await page.evaluate(() => {
        const row = document.querySelector(".op-door__body > .dl-row"), img = document.querySelector(".op-figure img").getBoundingClientRect(), fig = document.querySelector(".op-figure").getBoundingClientRect();
        return { gap: Math.round(row.getBoundingClientRect().top - row.previousElementSibling.getBoundingClientRect().bottom), figure: Math.round(fig.height), image: Math.round(img.height), wide: Math.round(img.width - fig.width) };
    });
    const tidy = g.gap <= 24 && g.image >= g.figure * 0.8;
    if (!tidy) failures++;
    console.log(`${tidy ? "PASS" : "FAIL"}  ${width}, a short panel: ${JSON.stringify(g)}`);
    await page.screenshot({ path: outPath(`arena-short-${width}.png`) });
}));
await browser.close();
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
