// After a pack chip takes you to its cards, scrolling by hand (a wheel, or a finger): a nudge either way
// leaves its chip lit; a long scroll lights the packs in order, never one and back; and nothing on the
// page jumps (the wall only moves as you scroll it).
//
//   node scripts/drivers/collection-nudge.mjs      (with the dev server and the API)
import { API } from "./_rival.mjs";
import { BASE, STORE_KEY, launchBrowser, makeSave, seedStorage } from "./_lib.mjs";

const SETS = ["Legend of Blue Eyes White Dragon", "Metal Raiders", "Spell Ruler", "Pharaoh's Servant", "Labyrinth of Nightmare", "Legacy of Darkness"];
const collection = {};
// Uneven numbers, so packs start in the middle of a row, as in a real collection.
await Promise.all(SETS.map(async (set, i) => {
    const { data } = await (await fetch(`${API}/api/cards?set=${encodeURIComponent(set)}`)).json();
    for (const c of data.slice(0, 37 + i * 4)) {
        const p = c.card_sets.find((s) => s.set_name === set);
        collection[`${c.id}_${p.set_code}_${p.set_rarity}`] = 1;
    }
}));
const ORDER = ["LOB", "MRD", "SRL", "PSV", "LON", "LOD"];
let failures = 0;
const browser = await launchBrowser();
await Promise.all([["desktop", { width: 1440, height: 900 }, {}], ["phone", { width: 412, height: 800 }, { isMobile: true, hasTouch: true }]].map(async ([tag, viewport, opts]) => {
    const page = await browser.newPage({ viewport, ...opts }), cdp = await page.context().newCDPSession(page);
    const save = { ...makeSave(), collection, currentSetIndex: 6 };
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
    await page.goto(`${BASE}/collection/`, { waitUntil: "networkidle" });
    await page.locator(".cvault").first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(1000);
    for (const [key, dy] of [["MRD", -25], ["PSV", 25], ["SRL", -160], ["LON", 160], ["MRD", 1500], ["LOD", -1500]]) {
        await page.locator(`[data-chip="${key}"]`).evaluate((el) => el.click());
        await page.waitForTimeout(1700);
        await page.evaluate(() => {
            window.__f = [];
            const box = document.querySelector(".cscroll"), until = performance.now() + 1500;
            const card = [...document.querySelectorAll(".cvault")].find((c) => c.getBoundingClientRect().top > 300), k = card.dataset.key;
            const look = () => {
                const c = document.querySelector(`[data-key="${CSS.escape(k)}"]`);
                window.__f.push({ lit: document.querySelector(".cscroll__chip--on")?.dataset.chip, top: Math.round(box.scrollTop), box: Math.round(box.getBoundingClientRect().top), at: c && Math.round(c.getBoundingClientRect().top + box.scrollTop) });
                if (performance.now() < until) requestAnimationFrame(look);
            };
            look();
        });
        const x = viewport.width / 2, y = 500;
        const sign = Math.sign(dy);
        // A finger covers a phone's height at most, so a long scroll is a few drags.
        for (let left = Math.abs(dy); left > 0; left -= 300) {
            const go = Math.min(300, left);
            if (tag === "desktop") for (let d = 0; d < go; d += 20) { await page.mouse.move(x, y); await page.mouse.wheel(0, sign * 20); }
            else {
                // (The browser takes the first 15px or so to tell a drag from a tap.)
                const touch = (type, d) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: y - sign * (d - 150) }] });
                await touch("touchStart", 0);
                for (let d = 5; d <= go + 15; d += 10) await touch("touchMove", d);
                await touch("touchEnd");
            }
        }
        await page.waitForTimeout(1500);
        const f = await page.evaluate(() => window.__f);
        const runs = (k) => f.map((r) => r[k]).filter((v, i, a) => v !== a[i - 1]);
        const lit = runs("lit"), tops = runs("top"), box = runs("box"), at = runs("at").filter((v) => v != null);
        // (A card's place in the wall, scrolling taken out: it should never move.)
        const shift = Math.max(...at) - Math.min(...at);
        const turned = tops.some((t, i) => i > 1 && Math.sign(t - tops[i - 1]) !== Math.sign(tops[1] - tops[0]) && Math.abs(t - tops[i - 1]) > 2);
        const order = lit.map((k) => ORDER.indexOf(k)), moved = Math.abs(tops.at(-1) - tops[0]), nudge = moved < 80;
        const steady = nudge ? lit.join() === key : order.every((o, i) => !i || Math.sign(o - order[i - 1]) === sign);
        const ok = steady && moved >= Math.abs(dy) / 3 && box.length === 1 && shift <= 2 && !turned;
        if (!ok) failures++;
        console.log(`${ok ? "PASS" : "FAIL"}  ${tag} ${key} ${dy > 0 ? "down" : "up"} ${Math.abs(dy)}: lit ${lit.join(">")}; wall top ${box.join(">")}; card shift ${shift}; scroll ${tops[0]}>${tops.at(-1)}${turned ? " TURNED BACK " + tops.join(",") : ""}`.slice(0, 420));
    }
}));
await browser.close();
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
