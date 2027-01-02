// Goes through every screen and dialog looking for spacing mistakes: texts touching each other or a
// field, lines of one text on top of each other, words cut off or off the screen, and what moves, or is
// cut off or covered, when a control is pointed at or focused (the measuring: _spacing.mjs). Takes a
// picture of each (out/spacing/<label>-<scene>-<width>.png): look at them too, the numbers don't see everything.
// Some lines are meant (names cut with an ellipsis, cards overlapping in a hand): read, don't count.
//
//   APP_BASE=http://localhost:3000 API_BASE=http://localhost:4000 node scripts/drivers/spacing-audit.mjs now
//   ONLY=menu,deck (scenes whose name starts so) · WIDTHS=360,412 · STATES=0 (no hover/focus pass)
//
// Needs the web dev server and the test API (npm run test-server -w @ygo/api).
import { mkdirSync } from "fs";
import { join } from "path";
import { BASE, OUT_DIR, STORE_KEY, launchBrowser, makeSave, openBotsArena, reward, seedStorage, throughPregame } from "./_lib.mjs";
import { rivalDuel, signUp } from "./_rival.mjs";
import { measureSpacing, measureStates } from "./_spacing.mjs";

const label = process.argv[2] ?? "now";
const WIDTHS = (process.env.WIDTHS ?? "360,390,412,768,1440").split(",").map(Number);
const HEIGHTS = { 360: 640, 390: 844, 412: 892, 768: 1024, 1440: 900 };
const ONLY = process.env.ONLY?.split(",");
const STATES = process.env.STATES !== "0";
const DIR = join(OUT_DIR, "spacing");
mkdirSync(DIR, { recursive: true });

const MON = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 89631139, 28279543, 9159938, 53375573, 36996508, 43500484, 40826495, 15025844];
const main = Array.from({ length: 40 }, (_, i) => MON[i % MON.length]);
const deck = (id, name) => ({ id, name, mainDeck: main, sideDeck: [], extraDeck: [] });
const LONG = "The Extraordinarily Long Name of a Deck";
const collection = Object.fromEntries([...MON.map((id) => [`${id}_LOB_Common`, 3]), ["89631139_LOB_Ultra Rare", 2], ["46986414_LOB_Ultra Rare", 1]]);
const save = makeSave({
    name: "A run with a rather long name for it", currentSetIndex: 2, collection, savedDecks: [deck("d1", "Beatdown"), deck("d2", LONG)],
    matchHistory: [{ setIndex: 0, winner: "player" }, { setIndex: 1, winner: "opponent" }],
    rewards: ["wheel-spin", "tournament-packs", "wildcard-rare", "ban", "snatch-steal", "wildcard-starlight"].map((prizeId) => reward({ prizeId, wonFromSetIndex: 1 })).concat(reward({ prizeId: "wildcard-ultra", status: "claimed" })),
});
const guest = (saves = [save]) => ({ [STORE_KEY]: JSON.stringify({ saves, activeSaveId: saves[0]?.id ?? null }), "ygo-guide": "off", "ygo-pack-sound": "off" });

const only = (name) => !ONLY || ONLY.some((o) => name.startsWith(o));
const found = new Map();
const browser = await launchBrowser();

for (const width of WIDTHS) {
    const viewport = { width, height: HEIGHTS[width] ?? 850 }, phone = width < 600, upright = phone || width === 768;
    const options = { viewport, ...(phone ? { isMobile: true, hasTouch: true } : {}) };
    const fresh = async (storage = guest()) => {
        const page = await (await browser.newContext(options)).newPage();
        await seedStorage(page, storage);
        // (Next's own badge, in dev, sits over the corner's buttons.)
        await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.head.insertAdjacentHTML("beforeend", "<style>nextjs-portal { display: none }</style>")));
        return page;
    };
    const go = async (page, path, wait = 900) => {
        await page.goto(`${BASE}${path}`, { waitUntil: "networkidle", timeout: 60_000 }).catch(() => {});
        await page.waitForTimeout(wait);
    };
    /** Measures and pictures what's on show. `root`: where the hover and focus pass looks (a dialog). */
    const look = async (page, name, { root, states = true } = {}) => {
        if (!only(name)) return;
        await page.waitForTimeout(500);
        await page.screenshot({ path: join(DIR, `${label}-${name}-${width}.png`) });
        const lines = await page.evaluate(measureSpacing, {});
        if (STATES && states) lines.push(...(await measureStates(page, { root, max: 40 }).catch((e) => [{ kind: "driver", what: name, detail: e.message.split("\n")[0] }])));
        for (const l of lines) {
            const k = `${name}\t${l.kind}\t${l.what}`;
            const e = found.get(k) ?? { widths: [], detail: l.detail };
            if (!e.widths.includes(width)) e.widths.push(width);
            found.set(k, e);
        }
        console.log(`      ${width} ${name}: ${lines.length}`);
    };
    /** One screen's run through its states; a step that can't be reached is said, and the rest goes on. */
    const scene = async (names, run) => {
        if (!names.some((n) => !ONLY || ONLY.some((o) => n.startsWith(o) || o.startsWith(n)))) return;
        try { await run(); } catch (e) { console.log(`STUCK ${width} ${names[0]}: ${e.message.split("\n").slice(0, 2).join(" ")}`); }
    };
    const button = (page, name) => page.getByRole("button", { name, exact: typeof name === "string" }).first();

    await scene(["title", "letter"], async () => {
        const page = await fresh(guest([]));
        await go(page, "/", 3500);
        await look(page, "title");
        await go(page, "/?invite", 4000);
        await look(page, "letter-envelope");
        await button(page, "Break the seal").click();
        await page.getByRole("form", { name: "Sign up" }).waitFor();
        await page.waitForTimeout(2500);
        await look(page, "letter-signup");
        await page.getByLabel("Duelist name", { exact: true }).fill("a b");
        await page.getByLabel("Email", { exact: true }).fill("not-an-email-at-all-but-quite-long@example");
        await page.getByLabel("Password", { exact: true }).fill("x");
        await page.waitForTimeout(900);
        await page.getByRole("button", { name: /Accept the Invitation/ }).click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(700);
        await look(page, "letter-signup-error", { states: false });
        await button(page, /Already invited/).click();
        await page.waitForTimeout(1500);
        await look(page, "letter-signin");
        await page.getByRole("button", { name: /forgot|lost/i }).first().click();
        await page.waitForTimeout(1500);
        await look(page, "letter-forgot");
        await go(page, "/?reset=nope", 3500);
        await look(page, "letter-reset");
        await go(page, "/?google=claim", 3500);
        await look(page, "letter-claim");
        await page.context().close();
    });

    await scene(["menu"], async () => {
        const page = await fresh();
        await go(page, "/menu/");
        await look(page, "menu");
        const item = (name) => page.locator(".menu-items").getByRole("button", { name: new RegExp(`^${name}`) });
        await item("SIGN IN").click();
        await look(page, "menu-signin");
        await page.getByLabel("Email or duelist name").fill("nobody-by-this-quite-long-name@example.com");
        await page.getByLabel("Password", { exact: true }).fill("not the password");
        await page.locator(".signin button[type=submit]").click();
        await page.waitForTimeout(1500);
        await look(page, "menu-signin-error", { states: false });
        await button(page, "Forgot password?").click();
        await look(page, "menu-forgot");
        await page.getByLabel("Email").fill("someone@example.com");
        await page.locator(".signin button[type=submit]").click();
        await page.waitForTimeout(1200);
        await look(page, "menu-forgot-sent", { states: false });
        await button(page, "Back to the menu").click();
        await item("OPTIONS").click();
        await look(page, "menu-options");
        await button(page, "Back to the menu").click();
        await item("LOAD GAME").click();
        await look(page, "menu-runs");
        await page.locator(".run__more").first().click();
        await look(page, "menu-runs-manage");
        await page.locator(".run__delete").click();
        await page.getByRole("alertdialog").waitFor();
        await look(page, "menu-dialog", { root: "[role=alertdialog]" });
        await button(page, "Cancel").click().catch(() => page.keyboard.press("Escape"));
        await button(page, "Back to the menu").click();
        await item("NEW GAME").click();
        await look(page, "menu-new");
        await page.getByRole("combobox", { name: "Starting set" }).click({ timeout: 2000 }).catch(async () => {
            await page.locator(".setup__choice").nth(1).click();
            await page.getByRole("combobox", { name: "Starting set" }).click({ timeout: 2000 });
        });
        await look(page, "menu-new-sets", { states: false });
        await page.context().close();
    });

    await scene(["pages"], async () => {
        const page = await fresh();
        for (const p of ["privacy", "terms", "join"]) { await go(page, `/${p}/${p === "join" ? "?code=nope" : ""}`); await look(page, `pages-${p}`); }
        await seedStorage(page, guest([]));
        await go(page, "/timeline/");
        await look(page, "pages-gate");
        await page.context().close();
    });

    await scene(["timeline", "packs"], async () => {
        const page = await fresh();
        await go(page, "/timeline/", 2000);
        await look(page, "timeline");
        await page.locator(".user-area__face:visible").click();
        await look(page, "timeline-user", { root: ".user-panel" });
        await go(page, "/packs/?set=2", 1500);
        await look(page, "packs-store");
        await page.locator(".store__actions .cartouche-btn").nth(1).click({ timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(1500);
        await look(page, "packs-list");
        await go(page, "/packs/?set=2", 1500);
        await page.getByRole("button", { name: /open/i }).first().click();
        await page.waitForTimeout(2000);
        await look(page, "packs-opener", { states: false });
        const b = await page.locator(".ps-pack").boundingBox();
        if (phone) await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height * 0.2); else await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
        await page.waitForTimeout(3000);
        await look(page, "packs-cards");
        await button(page, "Flip All").click({ timeout: 6000 });
        await page.waitForTimeout(3500);
        await look(page, "packs-flipped");
        await button(page, "Open All").click({ timeout: 4000 });
        await page.waitForTimeout(1800);
        await look(page, "packs-haul");
        await page.locator(".gallery__tile").first().click();
        await page.waitForTimeout(900);
        await look(page, "packs-closeup", { root: ".closeup" });
        await page.context().close();
    });

    await scene(["collection"], async () => {
        const page = await fresh();
        await go(page, "/collection/", 2000);
        await look(page, "collection");
        await button(page, "More").click();
        await look(page, "collection-more", { root: ".coll__menu" });
        await page.keyboard.press("Escape");
        await page.mouse.click(5, viewport.height / 2);
        if (phone) {
            await button(page, "Search your cards").click();
            await look(page, "collection-search");
            await page.locator(".coll__search input").fill("dragon");
            await page.waitForTimeout(700);
            await look(page, "collection-search-found", { states: false });
            await button(page, "Search your cards").click();
        }
        await button(page, /^Filters/).click();
        await page.waitForTimeout(600);
        await look(page, "collection-filters", { root: ".coll__drawer" });
        for (const g of ["Set", "Rarity", "ATK"]) await page.locator(".coll__drawer").getByRole("button", { name: g, exact: true }).click();
        await page.waitForTimeout(500);
        await look(page, "collection-filters-open", { root: ".coll__drawer" });
        await page.locator(".coll__drawer").getByRole("combobox", { name: "Set", exact: true }).click();
        await page.waitForTimeout(400);
        await look(page, "collection-filters-list", { states: false });
        await page.keyboard.press("Escape");
        await go(page, "/collection/", 1500);
        await button(page, phone ? "Switch to binder view" : "Binder").click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(1200);
        await look(page, "collection-binder");
        await go(page, "/collection/", 1500);
        if (phone) await button(page, "Switch to scroll view").click({ timeout: 1500 }).catch(() => {}); else await button(page, "Scroll").click({ timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(800);
        await page.locator(".cvault button, .cvault").first().click();
        await page.waitForTimeout(900);
        await look(page, "collection-closeup", { root: ".closeup" });
        await page.context().close();
    });

    await scene(["deck"], async () => {
        const page = await fresh();
        await go(page, "/deck-builder/", 2000);
        await look(page, "deck-empty");
        if (upright) { await button(page, "More").click(); await look(page, "deck-more"); await page.getByRole("menuitem", { name: "Load a deck" }).click(); } else await button(page, "Load Deck").click();
        await page.getByRole("dialog").waitFor();
        await look(page, "deck-load", { root: "[role=dialog]" });
        await page.locator(".ld__pick").nth(1).click();
        await button(page, "OK").click();
        await page.waitForTimeout(1200);
        await look(page, "deck");
        if (upright) {
            await button(page, /^Filters/).click();
            await page.waitForTimeout(700);
            await look(page, "deck-filters", { root: ".dp-sheet" });
            await page.locator(".dp-sheet__done").click();
            await page.waitForTimeout(500);
            await page.locator(".dp-tile__art").first().click();
            await page.waitForTimeout(900);
            await look(page, "deck-card", { states: false });
            await page.keyboard.press("Escape");
        }
        await go(page, "/deck-builder/", 1500);
        await page.getByRole("button", { name: /^Save/ }).first().click();
        await page.waitForTimeout(700);
        await look(page, "deck-save", { root: ".gd" });
        await page.context().close();
    });

    await scene(["rewards"], async () => {
        const page = await fresh();
        await go(page, "/rewards/", 2200);
        await look(page, "rewards");
        const n = await page.locator(".rw-queue button").count();
        for (let i = 0; i < n; i++) {
            await go(page, "/rewards/", 1500);
            await page.locator(".rw-queue button").nth(i).click({ timeout: 1500 }).catch(() => {});
            await page.waitForTimeout(900);
            await look(page, `rewards-${i}`, { states: false });
            const open = page.locator(".rw-screen .cartouche-btn, .rw-screen .rw-claim").first();
            if (!(await open.count())) continue;
            await open.click({ timeout: 1500 }).catch(() => {});
            await page.waitForTimeout(3500);
            await look(page, `rewards-${i}-open`, { states: false });
        }
        await page.context().close();
    });

    await scene(["record"], async () => {
        const page = await fresh();
        await go(page, "/record-match/?record=1", 1500);
        await look(page, "record");
        await button(page, "Record a victory").click();
        await page.getByRole("alertdialog").waitFor();
        await look(page, "record-confirm", { root: "[role=alertdialog]" });
        await button(page, "I won").click();
        await button(page, "Spin the wheel").waitFor({ timeout: 8000 });
        await page.waitForTimeout(800);
        await look(page, "record-wheel");
        await button(page, "Spin the wheel").click();
        await page.waitForTimeout(8000);
        await look(page, "record-prize");
        await seedStorage(page, guest());
        await go(page, "/record-match/?record=1", 1200);
        await button(page, "Record a defeat").click();
        await button(page, "I lost").click();
        await page.waitForTimeout(3000);
        await look(page, "record-defeat");
        await page.context().close();
    });

    await scene(["arena", "duel"], async () => {
        const page = await fresh();
        await openBotsArena(page);
        await page.waitForTimeout(1500);
        await look(page, "arena");
        await page.getByRole("radio").nth(2).dispatchEvent("click");
        await page.waitForTimeout(1200);
        await look(page, "arena-picked");
        if (phone) await page.locator(".op-door__lintel").click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(700);
        await look(page, "arena-door");
        await page.getByRole("combobox", { name: "Your deck" }).click({ timeout: 3000 });
        await look(page, "arena-decks", { states: false });
        await page.keyboard.press("Escape");
        if (!only("duel") && !ONLY?.some((o) => o.startsWith("duel"))) return void (await page.context().close());
        await openBotsArena(page);
        await page.getByRole("radio", { name: "Practice Bot", exact: true }).dispatchEvent("click");
        await page.waitForTimeout(600);
        await page.getByRole("button", { name: /^Duel the bot/ }).dispatchEvent("click");
        await page.getByRole("button", { name: "Rock", exact: true }).waitFor({ timeout: 40_000 });
        await page.waitForTimeout(1200);
        await look(page, "duel-pregame");
        await throughPregame(page);
        await page.waitForTimeout(5000);
        await look(page, "duel");
        await page.locator(".df-hand__card.is-glow, .df-hand__card").first().click({ force: true });
        await page.waitForTimeout(500);
        await look(page, "duel-card", { states: false });
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: /menu|settings|options/i }).first().click({ timeout: 3000 });
        await page.waitForTimeout(600);
        await look(page, "duel-menu");
        await page.context().close();
    });

    // A solo run against a bot rival, each width another one of the four.
    await scene(["rival"], async () => {
        const who = process.env.RIVAL ?? ["kaiba", "joey", "pegasus", "yami_yugi"][WIDTHS.indexOf(width) % 4];
        const you = await signUp(browser, `Seto${width}${Date.now().toString(36).slice(-4)}`, viewport);
        const { series } = await you.api("POST", "/api/series", { name: "A run against a bot", mode: "solo", startSetIndex: 1, packsPerSet: 10, rival: who });
        await you.api("POST", `/api/series/${series.id}/collection/import`, { cardIds: main, mode: "replace" });
        const opened = await you.api("POST", `/api/series/${series.id}/packs/open`, {});
        await you.api("POST", `/api/series/${series.id}/packs/${(opened.session ?? opened).id}/save`);
        await you.api("PUT", `/api/series/${series.id}/decks/main`, { name: "Dragon Beatdown", mainDeck: main, extraDeck: [], sideDeck: [] });
        const page = await you.context.newPage();
        await seedStorage(page, { [`activeSeriesId:${(await you.api("GET", "/api/auth/me")).user.id}`]: series.id, "ygo-guide": "off" });
        await go(page, "/record-match/", 1500);
        await page.waitForTimeout(4500);
        await look(page, "rival-play-talking", { states: false });
        await page.waitForTimeout(7000);
        await look(page, "rival-play");
        await page.getByRole("button", { name: /^Duel / }).click();
        await page.waitForURL(/duel/, { timeout: 60_000 });
        await page.waitForTimeout(2500);
        await look(page, "rival-pregame");
        for (let i = 0; i < 60 && !(await page.locator(".df-phases").count()); i++) {
            for (const n of ["Paper", "Duel!", "Go second"]) if (await page.getByRole("button", { name: n, exact: true }).count()) await page.getByRole("button", { name: n, exact: true }).click().catch(() => {});
            await page.waitForTimeout(400);
        }
        await page.waitForTimeout(4000);
        await look(page, "rival-duel", { states: false });
        await page.getByRole("button", { name: "Duel menu" }).click();
        await page.getByRole("button", { name: "Surrender", exact: true }).click();
        await look(page, "rival-surrender", { states: false });
        await page.getByRole("button", { name: "Surrender", exact: true }).click();
        await page.locator(".df-result").waitFor({ timeout: 20_000 });
        await page.waitForTimeout(5500);
        await look(page, "rival-result");
        await page.getByRole("button", { name: /On to game 2/ }).click();
        await page.waitForTimeout(3500);
        await look(page, "rival-siding");
        await you.context.close();
    });

    await scene(["duo"], async () => {
        // (The API lets 10 sign-ups through a minute.)
        const tag = Date.now().toString(36).slice(-4);
        const { you, rival, seriesId } = await rivalDuel(browser, { you: main, rival: main, viewport, challenge: false, names: [`Yugi${tag}`, `Katsuya Jonouchi${tag}`] });
        const page = you.page, me = await you.api("GET", "/api/auth/me");
        const settle = () => seedStorage(page, { [`activeSeriesId:${me.user?.id ?? me.id}`]: seriesId, "ygo-guide": "off" });
        await settle();
        await go(page, "/menu/", 1500);
        await look(page, "duo-menu");
        await page.locator(".menu-items").getByRole("button", { name: /^NEW GAME/ }).click();
        await page.locator(".setup__choice", { hasText: /friend|duo|two/i }).first().click();
        await look(page, "duo-new");
        await go(page, "/menu/", 1200);
        await page.locator(".menu-items").getByRole("button", { name: /^LOAD GAME/ }).click();
        await look(page, "duo-runs");
        await go(page, "/timeline/", 2000);
        await page.locator(".user-area__face:visible").click();
        await look(page, "duo-user", { root: ".user-panel" });
        await go(page, "/record-match/", 1800);
        await look(page, "duo-play");
        await go(page, "/record-match/?record=1", 1500);
        await look(page, "duo-record");
        await rival.api("POST", `/api/series/${seriesId}/reports`, { won: false }).catch((e) => console.log("      report:", e.message));
        await go(page, "/collection/", 1500);
        await page.locator(".nav-bell:visible").click();
        await look(page, "duo-bell");
        await go(page, "/record-match/", 1800);
        await look(page, "duo-pending");
        await you.context.close();
        await rival.context.close();
    });
}
await browser.close();

console.log("");
for (const [k, v] of [...found].sort(([a], [b]) => a.localeCompare(b))) console.log(`${k}\t${v.detail}\t[${v.widths.join(" ")}]`);
