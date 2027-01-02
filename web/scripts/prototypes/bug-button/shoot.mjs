// A mockup of "Report a bug", drawn onto the real screens (nothing of it is in the app): a scarab beside the bell, the note that
// introduces it once, its form, and its row in the duel's menu.      node scripts/prototypes/bug-button/shoot.mjs
import { BASE, launchBrowser, makeSave, outPath, seedStorage, STORE_KEY, throughPregame, openBotsArena } from "../../drivers/_lib.mjs";

const SCARAB = `<svg viewBox="0 0 24 24" width="23" height="23" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7.2 11 4.4 9.4 3.6 6.6M16.8 11l2.8-1.6.8-2.8M6.6 14.4H3.2M17.4 14.4h3.4M7.3 17.6l-2.6 1.6-.5 2.4M16.7 17.6l2.6 1.6.5 2.4"/></g><path fill="currentColor" d="M8.3 6.1C8.6 4 10.1 2.8 12 2.8s3.4 1.2 3.7 3.3c-1 .7-2.3 1-3.7 1s-2.7-.3-3.7-1ZM7.3 9.8c0-.9.3-1.7.7-2.4 1.1.7 2.5 1 4 1s2.900-.3 4-1c.4.7.7 1.500.7 2.400-1.300.6-3 .9-4.700.9s-3.400-.3-4.700-.9ZM11.400 12.100v9.700c-2.700-.4-4.600-3-4.600-6.600 0-1.400.1-2.700.4-3.900 1.200.5 2.700.8 4.200.8ZM12.600 12.100v9.700c2.700-.4 4.600-3 4.600-6.600 0-1.400-.1-2.700-.4-3.900-1.200.5-2.700.8-4.200.8Z"/></svg>`;
const BELL = `<button class="nav-bell"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5.5-6.84V3a1.5 1.5 0 0 0-3 0v1.16A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Z"/></svg></button>`;
const CSS = `
nextjs-portal { display: none; }
.mk-end { display: flex; gap: 8px; align-items: center; position: relative; }
.mk-note { position: absolute; right: 30px; top: 50px; width: 196px; padding: 11px 14px 12px; z-index: 60; text-align: left; border-radius: 10px; background: linear-gradient(#2a2036, #15101d); box-shadow: 0 0 0 1px rgba(224,181,79,.65), 0 12px 26px rgba(0,0,0,.75); font: 600 13px/1.4 var(--font-main); color: #e9dcba; }
.mk-note b { display: block; font: 800 14px/1.2 var(--font-display); color: #ffe08a; margin-bottom: 3px; }
.mk-note::before { content: ""; position: absolute; top: -6px; right: 31px; width: 11px; height: 11px; transform: rotate(45deg); background: #2a2036; box-shadow: -1px -1px 0 rgba(224,181,79,.65); }
.mk-lit .mk-bug { color: #ffe08a; box-shadow: inset 0 0 0 1px #ffe08a, 0 0 14px rgba(255,200,61,.7); }
.mk-area { width: 100%; min-height: 86px; padding: 10px 12px; border: 0; border-radius: 3px; resize: none; font: 600 16px/1.4 var(--font-main); color: #f1e7cc; background: rgba(8,6,4,.85); box-shadow: inset 0 0 0 1px rgba(255,224,138,.35), inset 0 2px 6px #000; }
.mk-pic { display: flex; align-items: center; gap: 12px; margin-top: 12px; text-align: left; font: 600 13px/1.35 var(--font-main); color: #d9ccaa; }
.mk-pic i { flex: none; width: 54px; height: 54px; border-radius: 6px; display: grid; place-items: center; border: 1.5px dashed rgba(224,181,79,.6); color: #ffe08a; font: 400 26px/1 var(--font-main); }
.mk-pic b { display: block; color: #ffe08a; }
.mk-sent { margin-top: 12px; text-align: left; font: 600 12px/1.45 var(--font-main); color: #a99d80; }
.mk-sent u { color: #d9c58e; text-underline-offset: 2px; }`;

const MAIN = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 89631139, 28279543, 9159938, 53375573, 36996508, 43500484, 40826495, 15025844];
const save = makeSave({ currentSetIndex: 5, collection: Object.fromEntries(MAIN.map((id) => [`${id}_LOB_Common`, 3])), savedDecks: [{ id: "d1", name: "Mine", mainDeck: Array.from({ length: 40 }, (_, i) => MAIN[i % MAIN.length]), sideDeck: [], extraDeck: [] }] });
const browser = await launchBrowser();
async function open(path, phone, wait) {
    const page = await browser.newPage(phone ? { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true } : { viewport: { width: 1440, height: 900 } });
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
    await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
    await page.locator(wait).first().waitFor({ timeout: 25000 });
    await page.waitForTimeout(1800);
    await page.addStyleTag({ content: CSS });
    return page;
}
const put = (page, note) => page.evaluate(([scarab, bell, note]) => {
    const bar = [...document.querySelectorAll(".phone-bar, .app-bar")].find((b) => b.getBoundingClientRect().height > 0);
    bar.querySelector("[class$=__name]").textContent = "Sato";
    bar.querySelector("[class$=__sub]").innerHTML = 'Stage 6<span class="stage-rival stage-rival--shadow"> · vs Yami Yugi</span>';
    const score = bar.querySelector(".phone-bar__score"), bug = `<button class="nav-bell mk-bug">${scarab}</button>`;
    const end = document.createElement("div");
    end.className = `mk-end ${note ? "mk-lit" : ""}`;
    end.innerHTML = `${bug}${score ? "" : bell}${note ? '<div class="mk-note"><b>Found a bug?</b>Tap the scarab any time. A picture helps.</div>' : ""}`;
    if (score) { end.style.cssText = "position:absolute;right:112px;top:12px;z-index:3"; bar.append(end); return; }
    const old = bar.querySelector(".ml-auto, .app-bar__end");
    old.innerHTML = "";
    old.append(end);
}, [SCARAB, BELL, note]);
const shot = async (page, name) => { await page.screenshot({ path: outPath(`bug-${name}.png`) }); console.log("drew", name); };

if (process.argv[2] !== "duel") await Promise.all([
    (async () => {
        const page = await open("/deck-builder/", true, ".dp-counts");
        await put(page, false); await shot(page, "phone-rest");
        await put(page, true); await shot(page, "phone-first");
        await put(page, false);
        await page.evaluate(() => {
            const d = document.createElement("div");
            d.className = "gd";
            d.innerHTML = `<div class="gd__tablet"><span class="gd__eye"></span><h2 class="gd__title">Report a bug</h2><div class="gd__message">
                <textarea class="mk-area" placeholder="What happened? What did you expect?"></textarea>
                <div class="mk-pic"><i>+</i><span><b>Add a picture</b>A screenshot, if you have one</span></div>
                <p class="mk-sent">Sent with it: this screen, your phone's model and size, and the game's version. <u>See exactly what</u></p></div>
                <div class="gd__buttons"><button class="gd__btn gd__btn--quiet"><span class="gd__btn-words">Cancel</span></button><button class="gd__btn"><span class="gd__btn-words">Send</span></button></div></div>`;
            document.body.append(d);
        });
        await page.waitForTimeout(700);
        await shot(page, "phone-form");
    })(),
    (async () => { const page = await open("/timeline/", true, ".phone-bar"); await put(page, false); await shot(page, "phone-campaign"); })(),
    (async () => { const page = await open("/deck-builder/", false, ".app-bar"); await put(page, true); await shot(page, "desktop"); })(),
]);
const page = await open("/menu/", true, "body");
await openBotsArena(page);
await page.getByRole("radio", { name: "Yami Yugi", exact: true }).click();
await page.getByRole("button", { name: /^(Start|Duel)/i }).first().click();
await throughPregame(page);
await page.addStyleTag({ content: CSS });
await page.waitForTimeout(3000);
await page.getByRole("button", { name: "Duel menu" }).click();
await page.evaluate(() => {
    const row = [...document.querySelectorAll(".df-opt")].find((b) => /What happened/.test(b.textContent)), bug = row.cloneNode(true);
    const walk = document.createTreeWalker(bug, NodeFilter.SHOW_TEXT), texts = [];
    while (walk.nextNode()) texts.push(walk.currentNode);
    texts[0].textContent = "Report a bug";
    texts[1].textContent = "Sends this duel with it, so it can be replayed";
    row.after(bug);
});
await page.waitForTimeout(500);
await shot(page, "phone-duel");
await browser.close();
