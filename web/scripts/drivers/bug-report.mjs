// Reporting a bug, in a browser: the scarab and its one-time note, the form (with a picture), the duel's menu, and the
// admins' page. Needs the dev server and the test server (see _lib.mjs):  API_BASE=http://localhost:4000 node scripts/drivers/bug-report.mjs
import { BASE, launchBrowser, makeSave, openBotsArena, outPath, seedStorage, STORE_KEY, throughPregame } from "./_lib.mjs";

const API = process.env.API_BASE ?? "http://localhost:4100";
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "  ok  " : "FAILED"} ${what}`); if (!ok) failed++; };
const MAIN = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 89631139, 28279543, 9159938, 53375573, 36996508, 43500484, 40826495, 15025844];
const save = makeSave({ currentSetIndex: 5, collection: Object.fromEntries(MAIN.map((id) => [`${id}_LOB_Common`, 3])), savedDecks: [{ id: "d1", name: "Mine", mainDeck: Array.from({ length: 40 }, (_, i) => MAIN[i % MAIN.length]), extraDeck: [] }] });
const PHONE = { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
const browser = await launchBrowser();
const open = async (size, saved, path, wait) => {
    const page = await (await browser.newContext(size)).newPage();
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [saved], activeSaveId: saved.id }), "ygo-guide": "off" });
    await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
    await page.locator(wait).first().waitFor({ timeout: 30000 });
    return page;
};
const scarab = (page) => page.locator("button[aria-label='Report a bug']:visible");
const note = (page) => page.locator(".bug-note:visible");
const stamp = Date.now().toString(36);

await Promise.all([
    (async () => { // A phone, a guest.
        const fresh = await open(PHONE, makeSave({ id: "fresh" }), "/collection/", ".phone-bar");
        await fresh.waitForTimeout(3500);
        check((await scarab(fresh).count()) === 1 && !(await note(fresh).count()), "phone: no note before there are cards");
        await fresh.close();

        const page = await open(PHONE, save, "/deck-builder/", ".dp-counts");
        await note(page).waitFor({ timeout: 9000 }).catch(() => {});
        check((await note(page).count()) === 1, "phone: the note shows once there are cards");
        await page.waitForTimeout(600);
        await page.screenshot({ path: outPath("bug-phone-note.png") });
        const box = await note(page).boundingBox(), at = await scarab(page).boundingBox();
        check(box && box.x >= 0 && box.x + box.width <= 390, `phone: the note is on the screen (${Math.round(box?.x)} to ${Math.round(box?.x + box?.width)})`);
        check(Math.abs(at.x + at.width / 2 - (box.x + box.width - 14.5 - 5.5)) < 3, "phone: its arrow points at the scarab");
        await page.locator(".dp-counts").first().tap();
        await page.reload();
        await page.locator(".dp-counts").first().waitFor();
        await page.waitForTimeout(3500);
        check(!(await note(page).count()), "phone: one tap and it never comes back");
        await page.screenshot({ path: outPath("bug-phone-rest.png") });

        await scarab(page).tap();
        await page.getByRole("dialog").waitFor();
        await page.waitForTimeout(500);
        await page.screenshot({ path: outPath("bug-phone-form.png") });
        await page.getByRole("button", { name: "Send", exact: true }).tap();
        check(/few words/.test(await page.locator(".bug-form .gd__wrong").innerText()), "form: an empty one isn't sent");
        await page.getByLabel("What happened").fill(`The dragon is upside down ${stamp}`);
        await page.locator(".bug-form input[type=file]").setInputFiles(outPath("bug-phone-rest.png"));
        await page.getByText("Change the picture").waitFor({ timeout: 8000 });
        await page.getByText("See exactly what").tap();
        await page.waitForTimeout(300);
        await page.screenshot({ path: outPath("bug-phone-filled.png") });
        const sending = page.waitForRequest((r) => r.url().endsWith("/api/bug-reports") && r.method() === "POST");
        await page.getByRole("button", { name: "Send", exact: true }).tap();
        const body = (await sending).postDataJSON();
        check(Object.keys(body).sort().join() === "context,image,text" && Object.keys(body.context).sort().join() === "device,screen,size,version", "form: sends just what it lists");
        await page.getByText("Thank you!").waitFor({ timeout: 10000 });
        check(true, `form: sent, with a picture of ${Math.round(body.image.length / 1024)} KB`);
        await page.screenshot({ path: outPath("bug-phone-sent.png") });
        await page.getByRole("button", { name: "Back to the game" }).tap();

        await page.goto(`${BASE}/timeline/`);
        await page.locator(".phone-bar").waitFor();
        await page.waitForTimeout(1500);
        check(!(await scarab(page).count()), "phone: left off the campaign screen");

        await openBotsArena(page);
        await page.getByRole("radio", { name: "Yami Yugi", exact: true }).click();
        await page.getByRole("button", { name: /^(Start|Duel)/i }).first().click();
        await throughPregame(page);
        await page.waitForTimeout(3000);
        await page.getByRole("button", { name: "Duel menu" }).click();
        await page.waitForTimeout(500);
        await page.screenshot({ path: outPath("bug-phone-duelmenu.png") });
        await page.getByRole("button", { name: /^Report a bug/ }).click();
        await page.getByLabel("What happened").fill(`The duel froze ${stamp}`);
        check(/and this duel/.test(await page.locator(".bug-form summary").innerText()), "duel: the form says the duel goes with it");
        await page.waitForTimeout(400);
        await page.screenshot({ path: outPath("bug-phone-duelform.png") });
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await page.getByText("Thank you!").waitFor({ timeout: 10000 });
        check(true, "duel: sent from the duel's menu");
        await page.getByRole("button", { name: "Back to the game" }).click();
        check((await page.locator(".df-phases").count()) > 0, "duel: the board is still there");
    })(),
    (async () => { // A computer.
        const page = await open({ viewport: { width: 1440, height: 900 } }, save, "/deck-builder/", ".app-bar");
        await note(page).waitFor({ timeout: 12000 }).catch(() => {});
        check((await note(page).count()) === 1, "desktop: the note shows");
        await page.waitForTimeout(600);
        await page.screenshot({ path: outPath("bug-desktop-note.png") });
        await scarab(page).click();
        await page.getByRole("dialog").waitFor();
        await page.keyboard.type("Typed straight away");
        check((await page.getByLabel("What happened").inputValue()) === "Typed straight away", "desktop: typing goes into the form");
        await page.waitForTimeout(400);
        await page.screenshot({ path: outPath("bug-desktop-form.png") });
        await page.keyboard.press("Escape");
        check(!(await page.getByRole("dialog").count()) && !(await note(page).count()), "desktop: Escape closes it");
        await page.goto(`${BASE}/menu/`);
        await page.getByRole("button", { name: /^options/i }).click();
        const link = page.getByRole("button", { name: "Report", exact: true });
        await link.waitFor();
        await page.waitForTimeout(1500);
        await page.screenshot({ path: outPath("bug-desktop-menu.png") });
        await link.click();
        check((await page.getByLabel("What happened").inputValue()) === "", "menu: Options opens the form");
    })(),
]);

// The admins' page: nothing for a stranger, everything for an admin (who's told in the bell).
const page = await open({ viewport: { width: 1440, height: 900 } }, save, "/reports/", ".bug-list");
check(/nothing here/.test(await page.locator(".bug-list").innerText()), "reports: nothing for a guest");
const name = `Adm${stamp}`.slice(0, 16);
const signup = await page.context().request.post(`${API}/api/auth/signup`, { headers: { origin: BASE }, data: { email: `${name}@example.com`, password: "heart of the cards", duelistName: name } });
check(signup.ok(), "an account for the admin");
await page.context().request.post(`${API}/__test/admin`, { headers: { origin: BASE }, data: { duelistName: name } });
await page.reload();
const small = await open(PHONE, save, "/menu/", ".menu-screen__links");
await small.getByRole("button", { name: /^options/i }).tap();
await small.waitForTimeout(1500);
await small.screenshot({ path: outPath("bug-phone-menu.png") });
const one = page.locator(".bug-one", { hasText: `upside down ${stamp}` });
await one.waitFor({ timeout: 15000 });
await page.waitForFunction(() => [...document.querySelectorAll(".bug-one img")].some((i) => i.naturalWidth > 0), null, { timeout: 10000 }).then(() => check(true, "reports: the picture shows"), () => check(false, "reports: the picture shows"));
await page.waitForTimeout(900); // (the page fades in)
await page.screenshot({ path: outPath("bug-reports-page.png") });
const href = await page.locator(".bug-one", { hasText: `duel froze ${stamp}` }).getByRole("link", { name: /moves/ }).getAttribute("href");
const duel = await (await page.context().request.get(href)).json();
check(duel.setup && Array.isArray(duel.answers) && !JSON.stringify(duel).includes("Tester"), "reports: the duel came with it, without the player's name");
await one.getByRole("button", { name: "Mark as done" }).click();
await page.locator(".bug-one.is-done").waitFor({ timeout: 5000 });
check(true, "reports: marked as done");
await one.getByRole("button", { name: "Delete" }).click();
await page.locator(".gd__btn", { hasText: "Delete" }).click();
await one.waitFor({ state: "detached", timeout: 5000 });
check(true, "reports: deleted");
await browser.close();
console.log(failed ? `\n${failed} FAILED` : "\nALL PASSED");
process.exit(failed ? 1 : 0);
