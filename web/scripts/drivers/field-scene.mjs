// A Field Spell sets the scene: its picture becomes the battlefield and the music follows it. In a
// scripted duel you play one, then another in its place.
//
//   npm run test-server -w @ygo/api
//   NEXT_PUBLIC_API_URL=http://localhost:4100 npm run dev -w web
//   node web/scripts/drivers/field-scene.mjs    (PHONE=1 for a phone; SCENES=4 for more of them;
//                                               LOOK=1 to photograph the brightest pictures, and a field each)

import { BASE, launchBrowser, outPath } from "./_lib.mjs";
import { rivalDuel } from "./_rival.mjs";

const phone = process.env.PHONE === "1", tag = phone ? "phone" : "desktop";
const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
/** Three of each, so the first hand has some: Yami, Umi, Forest, Mountain, Wasteland, Sogen, Necrovalley, Sanctuary in the Sky, Molten Destruction, Skyscraper. */
const fields = [59197169, 22702055, 87430998, 50913601, 23424603, 86318356, 47355498, 56433456, 19384334, 63035430];
/** The songs of those that have some. */
const SONGS = { 59197169: "duel/the-9th-circle", 87430998: "duel/tribal", 23424603: "duel/desert-chase", 63035430: "menu/midnight-cruiser", 47355498: "menu/eastern-synth" };
const wanted = Number(process.env.SCENES ?? 2);
let failures = 0;
const check = (ok, label) => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
    if (!ok) failures++;
};
const browser = await launchBrowser(), errors = [];
try {
    const SMALL = [91152256, 53153481, 17535588, 89091579, 32452818, 9159938, 53375573, 43500484];
    const three = (ids) => ids.flatMap((id) => [id, id, id]);
    const mine = [...three(fields), ...three(SMALL)].slice(0, 40);
    const { you, rival, duelId } = await rivalDuel(browser, { you: mine, rival: [...three(SMALL), ...three([15025844, 13039848, 85639257, 80770678, 28279543]), 40826495].slice(0, 40), viewport });
    const page = you.page;
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
        window.__songs = [];
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function () { window.__songs.push(this.src); return play.call(this); };
    });
    const game = await rival.play(duelId, () => null, { delay: 200 });
    await page.goto(`${BASE}/duel/?id=${duelId}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Rock", exact: true }).click({ timeout: 20000 });
    await rival.api("POST", `/api/duels/${duelId}/pregame`, { rps: "scissors" });
    await page.getByRole("button", { name: "Go first", exact: true }).click({ timeout: 20000 });
    await page.locator(".df-phases").waitFor({ timeout: 30000 });
    check((await page.locator(".fs-scene").count()) === 0, "no scene before a Field Spell");
    const seen = [];
    const until = Date.now() + 45000;
    while (seen.length < wanted && Date.now() < until) {
        await page.waitForTimeout(500);
        for (const card of await page.locator(".df-hand__card.is-glow").all()) {
            await card.click({ force: true, timeout: 1500 }).catch(() => {});
            await page.waitForTimeout(250);
            const activate = page.getByRole("button", { name: "Activate", exact: true }).first();
            if (!(await activate.count())) { await page.keyboard.press("Escape"); continue; }
            await activate.click({ force: true, timeout: 1500 }).catch(() => {});
            await page.waitForTimeout(700);
            const zone = page.locator(".df-zone.is-offered").first();
            if (await zone.count()) await zone.click({ force: true, timeout: 1500 }).catch(() => {});
            await page.waitForTimeout(3600);
            const codes = await page.locator(".fs-scene").evaluateAll((els) => els.map((e) => Number(e.dataset.code)));
            if (codes.length === 1 && !seen.includes(codes[0])) {
                seen.push(codes[0]);
                await page.mouse.move(5, 5);
                await page.screenshot({ path: outPath(`field-${codes[0]}-${tag}.png`) });
            }
            break;
        }
        // (Out of them this turn: on to the next.)
        const end = page.locator('[role="tab"][aria-label="End"]:not([disabled])');
        if (seen.length < wanted && !(await page.locator(".df-hand__card.is-glow").count()) && (await end.count())) await end.click({ timeout: 1500 }).catch(() => {});
    }
    check(seen.length >= 2, `each Field Spell sets its scene, one at a time (${seen.join(", ")})`);
    const songs = await page.evaluate(() => window.__songs.map((s) => s.split("/sounds/")[1]));
    console.log("      songs:", songs.join(" > "));
for (const code of seen) if (SONGS[code]) check(songs.includes(`${SONGS[code]}.mp3`), `the music follows ${code}`);
    check(errors.length === 0, `no page errors ${errors.join(" | ")}`);
    await page.screenshot({ path: outPath(`field-end-${tag}.png`) });
    if (process.env.LOOK) {
        // (Pictures only: the page's own scene, given other art, then copied for the rival's half.)
        for (const [name, me, opp] of [["sanctuary", 56433456, 0], ["umi", 22702055, 0], ["yami", 59197169, 0], ["both", 22702055, 59197169]]) {
            await page.evaluate(async ([me, opp]) => {
                document.querySelectorAll(".fs-copy").forEach((e) => e.remove());
                const scene = document.querySelector(".fs-scene"), kinds = { 22702055: "sea", 59197169: "dark", 56433456: "sky" };
                const dress = (el, side, code) => {
                    el.className = `fs-scene fs-scene--${side} ${opp ? "is-half" : ""} ${side === "opp" ? "fs-copy" : ""}`;
                    el.dataset.kind = kinds[code];
                    for (const i of el.querySelectorAll("image")) i.setAttribute("href", i.getAttribute("href").replace(/\d+\.jpg/, `${code}.jpg`));
                };
                if (opp) { const c = scene.cloneNode(true); scene.before(c); dress(c, "opp", opp); }
                dress(scene, "me", me);
            }, [me, opp]);
            await page.waitForTimeout(3000);
            await page.screenshot({ path: outPath(`look-${name}-${tag}.png`) });
        }
    }
    game.close();
} finally {
    await browser.close();
}
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
