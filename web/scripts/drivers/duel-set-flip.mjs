// A card Set from the hand turns over once: a monster (sideways) and a Spell or Trap, watched every frame.
//
//   node scripts/drivers/duel-set-flip.mjs      (with the dev server and the API; SHEET=<file.png> for its frames side by side)
import sharp from "sharp";
import { STORE_KEY, launchBrowser, makeSave, openBotsArena, outPath, practiceAgainstBot, seedStorage, throughPregame } from "./_lib.mjs";

const MAIN = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 28279543, 9159938, 46130346, 76103675, 38199696, 66788016, 4206964, 11868825]; // small monsters, then Spells and a Trap
const deck = { id: "d1", name: "Set", mainDeck: Array.from({ length: 40 }, (_, i) => MAIN[i % MAIN.length]), sideDeck: [], extraDeck: [] };
const save = makeSave({ currentSetIndex: 0, collection: Object.fromEntries(MAIN.map((id) => [`${id}_LOB_Common`, 3])), savedDecks: [deck] });
let failures = 0;
const check = (ok, label) => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok) failures++; };
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.addInitScript(() => {
    window.__watch = (uid) => {
        const seen = (window.__seen = []), t0 = performance.now();
        const tick = () => {
            const card = [...document.querySelectorAll(`.df-card[data-uid="${CSS.escape(uid)}"]`)].at(-1);
            if (card) {
                const flip = card.querySelector(".df-flip"), img = card.querySelector(".df-card__turn img");
                const cos = flip ? new DOMMatrix(getComputedStyle(flip).transform).m11 : /back/.test(img?.src ?? "back") ? -1 : 1;
                const b = card.getBoundingClientRect();
                seen.push({ t: Math.round(performance.now() - t0), cos: Math.round(cos * 100) / 100, flip: !!flip, x: b.x + b.width / 2, y: b.y + b.height / 2 });
            }
            if (performance.now() - t0 < 1900) requestAnimationFrame(tick);
        };
        tick();
    };
});
const cdp = await page.context().newCDPSession(page);
let shots = [];
cdp.on("Page.screencastFrame", (f) => { shots.push({ at: f.metadata.timestamp, data: f.data }); void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }); });
const pop = (name) => page.locator(".df-pop").getByRole("button", { name, exact: true }).last(); // (the last card's is still fading out)
const rows = [];
/** Sets the first card in hand that is (or isn't) a monster, and says what was seen of it. */
const setOne = async (monster) => {
    for (const card of await page.locator(".df-hand__card.is-glow").all()) {
        await card.click({ force: true, timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(300);
        if ((await pop("Set").count()) && !!(await pop("Normal Summon").count() || await pop("Summon").count()) === monster) {
            const uid = await card.getAttribute("data-uid");
            await pop("Set").click();
            const zone = page.locator(".df-zone__pick").nth(2);
            await zone.waitFor({ timeout: 2500 }).catch(() => {});
            shots = [];
            await cdp.send("Page.startScreencast", { format: "jpeg", quality: 80 });
            await page.evaluate((u) => window.__watch(u), uid);
            await zone.click({ force: true, timeout: 1500 }).catch(() => {});
            await page.waitForTimeout(2100);
            await cdp.send("Page.stopScreencast");
            return page.evaluate(() => window.__seen);
        }
        await page.keyboard.press("Escape");
        await card.click({ force: true, timeout: 1500 }).catch(() => {});
    }
    return null;
};
try {
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
    await openBotsArena(page);
    await practiceAgainstBot(page);
    await throughPregame(page);
    await page.locator(".df-hand__card.is-glow").first().waitFor({ timeout: 40_000 });
    await page.waitForTimeout(1500);
    for (const [what, monster] of [["monster", true], ["Spell or Trap", false]]) {
        const seen = await setOne(monster);
        if (!seen?.length) { check(false, `${what}: nothing was Set`); continue; }
        const faces = seen.map((s) => (s.cos >= 0 ? "front" : "back")), runs = faces.filter((f, i) => f !== faces[i - 1]);
        check(runs.join(" ") === "front back", `a ${what} turns over once (${runs.join(" → ")})`);
        const still = seen.find((s, i) => seen.slice(i).every((o) => Math.hypot(o.x - seen.at(-1).x, o.y - seen.at(-1).y) < 3)), turned = seen.findLast((s) => s.cos > -0.99);
        console.log(`      first seen ${seen[0].t} ms, over its zone ${still?.t} ms, turned ${turned?.t} ms`);
        const end = seen.at(-1), box = { left: Math.max(0, Math.round(end.x - 110)), top: Math.max(0, Math.round(end.y - 70)), width: 220, height: 260 };
        const from = shots.findIndex((_, i) => i > 0), some = shots.slice(from, from + 60).filter((_, i) => i % 3 === 0).slice(0, 14);
        rows.push(await Promise.all(some.map((s) => sharp(Buffer.from(s.data, "base64")).extract(box).toBuffer())));
    }
} catch (e) { check(false, e.message.split("\n")[0]); await page.screenshot({ path: outPath("set-stuck.png") }); }
if (process.env.SHEET && rows.length) {
    await sharp({ create: { width: 14 * 130, height: rows.length * 156, channels: 3, background: "#222" } })
        .composite((await Promise.all(rows.flatMap((r, y) => r.map(async (b, x) => ({ input: await sharp(b).resize(128).toBuffer(), left: x * 130, top: y * 156 }))))))
        .png().toFile(process.env.SHEET);
}
await browser.close();
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
