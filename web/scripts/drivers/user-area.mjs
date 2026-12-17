// The user area: the medallion in the bar opens a panel; a photo added there takes the place of
// the initial, in the bar and on the versus plate, and the rival sees it on theirs. On a desktop
// and a phone. Pictures: out/user-<label>-<screen>-<step>.png.
//
//   API_BASE=http://localhost:4000 APP_BASE=http://localhost:3107 node web/scripts/drivers/user-area.mjs after
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { BASE, launchBrowser, outPath } from "./_lib.mjs";
import { rivalDuel } from "./_rival.mjs";

const label = process.argv[2] ?? "now";
const PHOTO = join(dirname(fileURLToPath(import.meta.url)), "../../public/sprites/yugi_v2.png");
const MON = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 89631139, 28279543, 9159938, 53375573, 36996508, 43500484, 40826495, 15025844];
const deck = Array.from({ length: 40 }, (_, i) => MON[i % MON.length]);
const SCREENS = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };

let failed = 0;
const check = (ok, what) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); };
/** Opens the play screen of the series for this player. */
const open = async (player, page, seriesId) => {
    const me = await player.api("GET", "/api/auth/me");
    await page.goto(`${BASE}/favicon.ico`);
    await page.evaluate(([key, id]) => localStorage.setItem(key, id), [`activeSeriesId:${me.user?.id ?? me.id}`, seriesId]);
    await page.goto(`${BASE}/record-match`, { waitUntil: "networkidle" });
    await page.locator(".vs").waitFor();
};
/** Whether the medallion there shows a loaded photo. */
const photoIn = (page, where) => page.locator(`${where} .medal img`).first().evaluate((img) => img.complete && img.naturalWidth > 0).catch(() => false);

const browser = await launchBrowser();
try {
    let n = 0;
    for (const [screen, viewport] of Object.entries(SCREENS)) {
        if (n++) await new Promise((r) => setTimeout(r, 13_000)); // the API lets 10 sign-ups through a minute
        const tag = Date.now().toString(36).slice(-5);
        const { you, rival, seriesId } = await rivalDuel(browser, { you: deck, rival: deck, viewport, names: [`Yugi ${tag}`, `Katsuya J${tag}`], contextOptions: { deviceScaleFactor: 2 } });
        const page = you.page;
        const bar = screen === "phone" ? ".phone-bar" : ".app-bar";
        await open(you, page, seriesId);
        check((await page.locator(`${bar} .medal b`).innerText()) === "Y" , `${screen}: without a photo the bar shows the initial`);

        await page.locator(`${bar} .user-area__face`).click();
        await page.locator(".user-panel").waitFor();
        await page.screenshot({ path: outPath(`user-${label}-${screen}-1-panel.png`) });
        const box = await page.locator(".user-panel").boundingBox();
        check(box.x >= 0 && box.x + box.width <= viewport.width, `${screen}: the panel is inside the screen`);
        const note = await page.locator(".user-panel__note").last().evaluate((p) => ({ h: p.getBoundingClientRect().height - parseFloat(getComputedStyle(p).paddingBottom), line: parseFloat(getComputedStyle(p).lineHeight) }));
        check(note.h <= note.line + 1, `${screen}: the note under the photo button is one line`);

        await page.locator(".user-panel input[type=file]").setInputFiles(PHOTO);
        await page.locator(".user-panel__head .medal img").waitFor();
        await page.waitForTimeout(600);
        check(await photoIn(page, bar), `${screen}: the photo is in the bar`);
        check(await photoIn(page, ".vs-side:first-child"), `${screen}: and on your side of the versus plate`);
        await page.screenshot({ path: outPath(`user-${label}-${screen}-2-photo.png`) });

        await page.keyboard.press("Escape");
        check((await page.locator(".user-panel").count()) === 0, `${screen}: Escape closes the panel`);
        await page.screenshot({ path: outPath(`user-${label}-${screen}-3-plate.png`) });

        // The rival's own screen: your photo on their plate (on the rival's side, in the red rim).
        const theirs = await rival.context.newPage();
        await open(rival, theirs, seriesId);
        check(await photoIn(theirs, ".vs-side--rival"), `${screen}: the rival sees your photo`);
        await theirs.screenshot({ path: outPath(`user-${label}-${screen}-4-rival.png`) });

        // Taking it away brings the initial back.
        await page.locator(`${bar} .user-area__face`).click();
        await page.getByRole("button", { name: "Remove photo" }).click();
        await page.locator(`${bar} .user-area__face .medal b`).waitFor();
        check(true, `${screen}: removing it brings the initial back`);
        await you.context.close();
        await rival.context.close();
    }
} finally { await browser.close(); }
process.exit(failed ? 1 : 0);
