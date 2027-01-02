// The joke in the duel's log: a draw Yugi bent (marked `fated` by the engine: api/test/shadow.test.ts) has a small "i", and pressing
// it plays a video over the duel. Here the rival's draws are marked on their way to the screen, so there's no waiting for a tough spot.
//   npm run test-server -w @ygo/api; node web/scripts/drivers/duel-heart-video.mjs          (PHONE=1 for a phone)
import { launchBrowser, makeSave, outPath, seedStorage, STORE_KEY, throughPregame, openBotsArena } from "./_lib.mjs";

const phone = process.env.PHONE === "1", size = phone ? "phone" : "desktop";
let failures = 0;
const check = (ok, label) => {
    console.log(`${size} ${ok ? "PASS" : "FAIL"}  ${label}`);
    if (!ok) failures++;
};
const MAIN = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 89631139, 28279543, 9159938, 53375573, 36996508, 43500484, 40826495, 15025844];
const save = makeSave({ currentSetIndex: 0, collection: Object.fromEntries(MAIN.map((id) => [`${id}_LOB_Common`, 3])), savedDecks: [{ id: "d1", name: "Mine", mainDeck: Array.from({ length: 40 }, (_, i) => MAIN[i % MAIN.length]), sideDeck: [], extraDeck: [] }] });
const browser = await launchBrowser();
const page = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
const asked = [];
page.on("request", (r) => /youtube|pot-of-greed/.test(r.url()) && asked.push(r.url()));
await page.addInitScript(() => {
    const add = Worker.prototype.addEventListener;
    Worker.prototype.addEventListener = function (kind, f, ...rest) {
        if (kind !== "message") return add.call(this, kind, f, ...rest);
        return add.call(this, kind, (e) => {
            for (const frame of e.data?.frames ?? []) for (const x of frame.events) if (x.k === "draw" && x.side === "opp" && x.count === 1) x.fated = true;
            f(e);
        }, ...rest);
    };
});
try {
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
    await openBotsArena(page);
    await page.getByRole("radio", { name: "Yami Yugi", exact: true }).click();
    await page.getByRole("button", { name: /^(Start|Duel)/i }).first().click();
    await throughPregame(page);
    await page.locator(".df-arena").waitFor({ timeout: 20000 });
    const mark = page.locator(".df-log__i").first(), end = Date.now() + 45000;
    const openLog = async () => {
        await page.getByRole("button", { name: "Duel menu" }).click();
        await page.getByText("What happened").click();
    };
    // Turns are ended until the rival has drawn.
    while (Date.now() < end) {
        if (phone) { await openLog(); await page.waitForTimeout(300); }
        if (await mark.count()) break;
        if (phone) await page.getByText("Back to the duel").click();
        for (const name of ["End", "No"]) await page.locator(name === "End" ? '.df-phase[aria-label="End"]' : ".df-sheet button", name === "No" ? { hasText: /^No$/ } : {}).first().click({ timeout: 400 }).catch(() => {});
        await page.waitForTimeout(900);
    }
    check(await mark.count() > 0, "the rival's bent draw has an i in the log");
    check(!asked.length, "the video isn't fetched before it's pressed");
    await page.screenshot({ path: outPath(`heart-log-${size}.png`) });
    await mark.click();
    await page.locator(".heart-video video").waitFor();
    await page.waitForTimeout(2500);
    const player = await page.locator(".heart-video video").evaluate((v) => ({ error: v.error?.message ?? "", at: v.currentTime, paused: v.paused, muted: v.muted, width: v.videoWidth }));
    check(!player.error && player.at > 1 && !player.paused && !player.muted && player.width === 720, `it plays, with sound (${JSON.stringify(player)})`);
    check(!asked.some((u) => /youtube/.test(u)), "nothing comes from YouTube");
    const box = await page.locator(".heart-video__frame").boundingBox(), view = page.viewportSize();
    check(box.x >= 0 && box.y >= 44 && box.x + box.width <= view.width && box.y + box.height <= view.height, "the video and its close button are on the screen");
    await page.screenshot({ path: outPath(`heart-video-${size}.png`) });
    await page.locator(".heart-video__close").click();
    check(!(await page.locator(".heart-video").count()) && (await page.locator(".df-arena").count()) > 0, "closed, the duel is still there");
} catch (e) {
    check(false, e.message.split("\n")[0]);
    await page.screenshot({ path: outPath(`heart-FAIL-${size}.png`) });
}
await browser.close();
process.exit(failures ? 1 : 0);
