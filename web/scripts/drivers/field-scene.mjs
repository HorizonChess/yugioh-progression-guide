// A Field Spell sets the scene: its picture becomes the battlefield. In a
// scripted duel you play one, then another in its place.
//
//   npm run test-server -w @ygo/api
//   NEXT_PUBLIC_API_URL=http://localhost:4100 npm run dev -w web
//   node web/scripts/drivers/field-scene.mjs    (PHONE=1 for a phone; SCENES=4 for more of them;
//                                               RIVAL=old or new: the rival plays one too, under
//                                               the rules before or after July 2014)

import { BASE, launchBrowser, outPath } from "./_lib.mjs";
import { rivalDuel } from "./_rival.mjs";

const phone = process.env.PHONE === "1", tag = phone ? "phone" : "desktop";
const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
/** Three of each, so the first hand has some: Yami, Umi, Forest, Mountain, Wasteland, Sogen, Necrovalley, Sanctuary in the Sky, Molten Destruction, Skyscraper. */
const fields = [59197169, 22702055, 87430998, 50913601, 23424603, 86318356, 47355498, 56433456, 19384334, 63035430];
const against = process.env.RIVAL;
const wanted = against ? 1 : Number(process.env.SCENES ?? 2);
let failures = 0;
const check = (ok, label) => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
    if (!ok) failures++;
};
const browser = await launchBrowser(), errors = [];
try {
    const SMALL = [91152256, 53153481, 17535588, 89091579, 32452818, 9159938, 53375573, 43500484];
    const three = (ids) => ids.flatMap((id) => [id, id, id]);
    const [yours, theirs] = against ? [fields.slice(1, 6), [59197169, ...fields.slice(6)]] : [fields, []];
    const mine = [...three(yours), ...three(SMALL), 15025844].slice(0, 40);
    const { you, rival, duelId } = await rivalDuel(browser, { you: mine, startSetIndex: against === "new" ? 84 : 1, rival: [...three(theirs), ...three(SMALL), ...three([15025844, 13039848, 85639257, 80770678, 28279543]), 40826495].slice(0, 40), viewport });
    const page = you.page;
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
        window.__songs = [];
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function () { window.__songs.push(this.src); return play.call(this); };
    });
    let played = 0, ready = false;
    const game = await rival.play(duelId, (p) => {
        const field = against && ready && !played && p.kind === "actions" && p.actions.find((a) => a.verb === "activate" && theirs.includes(a.code));
        if (!field) return null;
        played = field.code;
        return { kind: "choice", id: field.id };
    }, { delay: 200 });
    await page.goto(`${BASE}/duel/?id=${duelId}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Rock", exact: true }).click({ timeout: 20000 });
    await rival.api("POST", `/api/duels/${duelId}/pregame`, { rps: "scissors" });
    await page.getByRole("button", { name: "Go first", exact: true }).click({ timeout: 20000 });
    await page.locator(".df-phases").waitFor({ timeout: 30000 });
    check((await page.locator(".fs-scene").count()) === 0, "no scene before a Field Spell");
    // Every frame: a scene that changes size on the way (from half the table to all of it), and a card of the hand that leaves the screen.
    await page.evaluate(() => {
        window.__jumps = []; window.__low = -Infinity; const halves = new Map();
        const tick = () => {
            for (const e of document.querySelectorAll(".fs-scene")) {
                const half = e.classList.contains("is-half");
                if (halves.has(e) && halves.get(e) !== half) window.__jumps.push(`${e.dataset.code} ${half ? "to half" : "to whole"}`);
                halves.set(e, half);
            }
            for (const e of document.querySelectorAll(".df-hand__card")) if (!e.style.transform.includes("translate3d")) window.__low = Math.max(window.__low, e.getBoundingClientRect().bottom - innerHeight);
            requestAnimationFrame(tick);
        };
        tick();
    });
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
    if (against) {
        /** The card face-up in a Field Zone, and the scene on that side: they must be the same. */
        const sides = () => page.evaluate(() => Object.fromEntries(["me", "opp"].map((side) => {
            const img = [...document.querySelectorAll(`[data-zone="${side}:field:0"] img`)].map((i) => Number(i.src.match(/cards\/(\d+)/)?.[1])).find(Boolean) ?? 0;
            const scene = document.querySelector(`.fs-scene--${side}`);
            return [side, { card: img, scene: Number(scene?.dataset.code ?? 0), half: !!scene?.classList.contains("is-half") }];
        })));
        ready = true;
        const first = await sides();
        check(first.me.card && first.me.card === first.me.scene && !first.me.half, `yours alone fills the table ${JSON.stringify(first.me)}`);
        for (let i = 0; i < 50 && !played; i++) {
            const end = page.locator('[role="tab"][aria-label="End"]:not([disabled])');
            if (await end.count()) await end.click({ timeout: 1500 }).catch(() => {});
            await page.waitForTimeout(700);
        }
        await page.waitForTimeout(6000);
        const both = await sides();
        console.log("     ", JSON.stringify(both));
        check(played && both.opp.card === played && both.opp.scene === played, "the rival's scene is the rival's card");
        check(both.me.scene === both.me.card, "and yours is yours");
        check(against === "new" ? both.me.card && both.me.half && both.opp.half : !both.me.card && !both.opp.half, against === "new" ? "each has their own half" : "theirs replaced yours, and fills the table");
        await page.screenshot({ path: outPath(`field-rival-${against}-${tag}.png`) });
    } else check(seen.length >= 2, `each Field Spell sets its scene, one at a time (${seen.join(", ")})`);
    const { jumps, low } = await page.evaluate(() => ({ jumps: window.__jumps, low: Math.round(window.__low) }));
    if (against !== "new") check(!jumps.length, `no scene changes size on the way ${jumps.join(", ")}`);
    check(low <= 0, `the hand stays on the screen (its lowest corner is ${-low}px above the edge)`);
    const songs = await page.evaluate(() => window.__songs.map((s) => s.split("/sounds/")[1]));
    console.log("      songs:", songs.join(" > "));
    check(songs.length > 0 && new Set(songs).size === 1, "the music plays on, whatever the field");
    check(errors.length === 0, `no page errors ${errors.join(" | ")}`);
    await page.screenshot({ path: outPath(`field-end-${tag}.png`) });
    game.close();
} finally {
    await browser.close();
}
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
