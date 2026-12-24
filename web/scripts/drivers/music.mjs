// The background music and the sound of cards turning over, listened to in a real browser: nothing
// plays before the first touch, "Music" and "Sound" in Options silence it, the Bots Arena and a duel have tracks of their own, the duel menu
// switches it, and in a scripted duel a monster turned face-down by an effect, and one turned up by
// an attack, are both heard.
//
//   npm run test-server -w @ygo/api
//   NEXT_PUBLIC_API_URL=http://localhost:4100 npm run dev -w web
//   node web/scripts/drivers/music.mjs          (PHONE=1 for a phone; ONLY=menu, duel, rivals or decider for one part)

import { readFileSync } from "node:fs";
import { BASE, launchBrowser, outPath } from "./_lib.mjs";
import { API, rivalDuel } from "./_rival.mjs";

const phone = process.env.PHONE === "1", tag = phone ? "phone" : "desktop";
const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
let failures = 0;
const check = (ok, label) => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
    if (!ok) failures++;
};

/** Listens in on the page: the level of everything sent to the speakers, and each recording started (told by its length). */
const LISTEN = () => {
    window.__taps = [];
    window.__clips = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...a) { window.__clips.push(this.buffer.duration); return start.apply(this, a); };
    window.__songs = [];
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { window.__players = [this]; return play.call(this).then((r) => { window.__songs.push(this.src); return r; }); };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, ...rest) {
        if (to instanceof AudioDestinationNode) {
            const tap = this.context.createAnalyser();
            tap.fftSize = 32768;
            connect.call(this, tap);
            window.__taps.push(tap);
        }
        return connect.call(this, to, ...rest);
    };
    window.__level = () => Math.max(0, ...window.__taps.filter((t) => t.context.state === "running").map((t) => {
        const d = new Float32Array(t.fftSize);
        t.getFloatTimeDomainData(d);
        return Math.sqrt(d.reduce((a, x) => a + x * x, 0) / d.length);
    }));
};
/** The card sounds, told by their lengths in seconds. */
const TURN_UP = 0.24, TURN_DOWN = 0.3;
const songsOn = (page, folder) => page.evaluate((f) => window.__songs.filter((s) => s.includes(`/sounds/${f}/`)), folder);

const mobile = phone ? { isMobile: true, hasTouch: true } : {};
const browser = await launchBrowser();
const errors = [];

/** The menu: the first touch, and the switches in Options. */
async function menu() {
    const page = await browser.newPage({ viewport, ...mobile });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(LISTEN);
    await page.addInitScript(() => localStorage.setItem("ygo-guide", "off"));
    const level = () => page.evaluate(() => window.__level());
    await page.goto(`${BASE}/menu/`, { waitUntil: "networkidle" });
    await page.waitForTimeout(1500);
    check((await level()) === 0, "silent before the first touch");
    await (phone ? page.touchscreen.tap(5, 5) : page.mouse.click(5, 5));
    await page.waitForTimeout(6000);
    const calm = await level();
    check((await songsOn(page, "menu")).length > 0 && calm > 0.001 && calm < 0.12, `after it, the menu's track plays (level ${calm.toFixed(4)})`);
    // At a song's end the next one follows, by itself.
    const before = new Set(await songsOn(page, "menu"));
    await page.evaluate(() => { const [p] = window.__players; p.currentTime = p.duration - 0.6; });
    await page.waitForTimeout(3500);
    check((await songsOn(page, "menu")).some((s) => !before.has(s)) && (await level()) > 0.001, "at its end another song follows");
    await page.getByText("OPTIONS", { exact: true }).first().click({ timeout: 8000 });
    const option = (note) => page.locator(".menu-option", { hasText: note });
    const music = option("Music in the background"), sound = option("every other sound");
    await music.waitFor({ timeout: 8000 });
    await page.screenshot({ path: outPath(`music-options-${tag}.png`) });
    await music.click();
    await page.waitForTimeout(3500);
    check((await level()) < 0.0005, "Music off: silent");
    await music.click();
    await page.waitForTimeout(5000);
    check((await level()) > 0.001, "Music on again: it plays");
    await sound.click();
    await page.waitForTimeout(3500);
    check((await level()) < 0.0005, "Sound off: the music stops with it");
    check(await music.locator("input").isDisabled(), "and its switch is greyed");
    await sound.click();
    check((await songsOn(page, "arena")).length === 0, "the menu does not play the arena's track");
    await page.goto(`${BASE}/bots-arena/`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);
    await (phone ? page.touchscreen.tap(5, 300) : page.mouse.click(5, 300));
    await page.waitForTimeout(6000);
    const arena = await level();
    check((await songsOn(page, "arena")).length > 0 && arena > 0.001 && arena < 0.12, `the Bots Arena plays its own (level ${arena.toFixed(4)})`);
}

/** A duel: the rival summons a monster and turns it face-down; you attack it, and it holds. */
async function duel() {
    const STEALTH_BIRD = 3510565, GOLEM_SENTRY = 52323207, BOOK_OF_MOON = 14087893;
    const three = (...ids) => ids.flatMap((id) => [id, id, id]);
    const WALLS = [15025844, 13039848, 85639257, 80770678];
    const SMALL = [91152256, 53153481, 17535588, 89091579, 32452818, 9159938, 53375573, 43500484, 40826495];
    const theirs = [...three(STEALTH_BIRD, GOLEM_SENTRY, BOOK_OF_MOON, ...WALLS), ...three(...SMALL)].slice(0, 40);
    const mine = three(...SMALL, ...WALLS, 28279543).slice(0, 40);
    const { you, rival, duelId } = await rivalDuel(browser, { you: mine, rival: theirs, viewport });
    const page = you.page;
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(LISTEN);
    const heard = (length) => page.evaluate((l) => window.__clips.filter((x) => Math.abs(x - l) < 0.012).length, length);
    const summonOrder = [STEALTH_BIRD, GOLEM_SENTRY, ...WALLS];
    const game = await rival.play(duelId, (p) => {
        if (p.kind !== "actions") return null;
        const down = p.actions.find((x) => x.verb === "activate" && [STEALTH_BIRD, GOLEM_SENTRY, BOOK_OF_MOON].includes(x.code));
        const summon = summonOrder.map((c) => p.actions.find((x) => x.verb === "summon" && x.code === c)).find(Boolean);
        const pick = summon ?? down;
        return pick ? { kind: "choice", id: pick.id } : null;
    }, { delay: 300 });
    try {
        // Rock beats the rival's Scissors; you go second, so the rival plays first.
        await page.goto(`${BASE}/duel/?id=${duelId}`, { waitUntil: "networkidle" });
        await page.getByRole("button", { name: "Rock", exact: true }).click({ timeout: 20000 });
        await rival.api("POST", `/api/duels/${duelId}/pregame`, { rps: "scissors" });
        await page.getByRole("button", { name: "Go second", exact: true }).click({ timeout: 20000 });
        await page.locator(".df-phases").waitFor({ timeout: 30000 });
        const btn = (name) => page.getByRole("button", { name, exact: true });
        const phase = (name) => page.locator(`[role="tab"][aria-label="${name}"]:not([disabled])`);
        const glowing = page.locator(".df-card.is-glow").first();
        let summoned = false, idle = 0;
        const until = Date.now() + 45000;
        for (let i = 0; Date.now() < until; i++) {
            if (process.env.DEBUG && i % 12 === 0) await page.screenshot({ path: outPath(`music-debug-${i}.png`) });
            if ((await heard(TURN_DOWN)) && (await heard(TURN_UP))) break;
            await page.waitForTimeout(350);
            const zone = page.locator(".df-zone.is-offered").first();
            if (await btn("No").count()) { await btn("No").click({ timeout: 1500 }).catch(() => {}); continue; }
            if (await zone.count()) { await zone.click({ force: true, timeout: 1500 }).catch(() => {}); continue; }
            if (await page.getByText("Choose the card to discard").count()) { await page.locator(".df-hand__card.is-glow").first().click({ force: true, timeout: 1500 }).catch(() => {}); continue; }
            if (!(await phase("End").count())) continue; // not your move
            // (End can be tapped ahead of time while the board catches up: wait for the phase itself.)
            const now = await page.locator('[role="tab"][aria-selected="true"]').first().getAttribute("aria-label").catch(() => "");
            if (!["Main 1", "Battle", "Main 2"].includes(now ?? "")) continue;
            const inBattle = now === "Battle";
            if (inBattle && (await glowing.count())) {
                await glowing.click({ force: true, timeout: 1500 }).catch(() => {});
                await page.waitForTimeout(250);
                if (await btn("Attack").count()) {
                    await btn("Attack").first().click({ force: true, timeout: 1500 }).catch(() => {});
                    await page.waitForTimeout(400);
                    if (await glowing.count()) await glowing.click({ force: true, timeout: 1500 }).catch(() => {});
                    await page.waitForTimeout(1200);
                    continue;
                }
            }
            // Main Phase: summon the first card in hand that can be, then on to battle.
            if (!inBattle && !summoned) {
                for (const card of await page.locator(".df-hand__card.is-glow").all()) {
                    await card.click({ force: true, timeout: 1500 }).catch(() => {});
                    await page.waitForTimeout(200);
                    summoned = (await btn("Normal Summon").count()) > 0;
                    if (summoned) { await btn("Normal Summon").first().click({ force: true, timeout: 1500 }).catch(() => {}); break; }
                    await page.keyboard.press("Escape");
                }
                if (summoned) { idle = 0; continue; }
            }
            const battle = phase("Battle");
            if (summoned && !inBattle && (await battle.count())) { await battle.click({ timeout: 1500 }).catch(() => {}); idle = 0; continue; }
            // Nothing to do for a moment (the hand lights up a little after the turn begins): end the turn.
            if (++idle < 4) continue;
            idle = 0;
            summoned = false;
            await phase("End").click({ timeout: 1500 }).catch(() => {});
        }
        check((await heard(TURN_DOWN)) > 0, "a monster turned face-down by an effect is heard");
        check((await heard(TURN_UP)) > 0, "a face-down monster attacked is heard turning up");
        check((await songsOn(page, "duel")).length > 0, "the duel plays its own track");
        // The duel's own switch for the music.
        await page.getByRole("button", { name: "Duel menu" }).click();
        await page.getByRole("button", { name: /^Music: on/ }).click();
        check((await page.getByRole("button", { name: /^Music: off/ }).count()) === 1, "the duel menu switches the music off");
        await page.screenshot({ path: outPath(`music-duel-${tag}.png`) });
    } finally {
        await page.screenshot({ path: outPath(`music-duel-end-${tag}.png`) }).catch(() => {});
        game.close();
    }
}

/** Guest duels against duelists of the Bots Arena: each plays a song of their own (as listed in src/lib/music.ts). */
async function rivals() {
    const listed = readFileSync(new URL("../../src/lib/music.ts", import.meta.url), "utf8");
    const small = [91152256, 53153481, 17535588, 89091579, 32452818, 9159938, 53375573, 43500484, 40826495, 15025844, 13039848, 85639257, 80770678, 28279543].flatMap((id) => [id, id, id]).slice(0, 40);
    await Promise.all(["joey", "yami_bakura", "ishizu"].map(async (id) => {
        const songs = listed.match(new RegExp(`\\b${id}: \\[([^\\]]+)\\]`))[1].match(/[\w-]+\/[\w-]+/g);
        const context = await browser.newContext({ viewport, ...mobile });
        const page = await context.newPage();
        page.on("pageerror", (e) => errors.push(e.message));
        await page.addInitScript(LISTEN);
        const res = await context.request.post(`${API}/api/duels/practice`, { headers: { Origin: BASE }, data: { deck: { main: small, extra: [] }, setName: "Metal Raiders", against: "bot", duelist: { id } } });
        const body = await res.json();
        if (!res.ok()) return check(false, `a duel with ${id}: ${res.status()} ${JSON.stringify(body)}`);
        await page.addInitScript(([duel, token]) => localStorage.setItem("guestDuelTokens", JSON.stringify({ [duel]: { token, at: Date.now() } })), [body.duel.id, body.token]);
        await page.goto(`${BASE}/duel/?id=${body.duel.id}`, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(3000);
        await (phone ? page.touchscreen.tap(5, 300) : page.mouse.click(5, 300));
        await page.waitForTimeout(5000);
        const heard = await page.evaluate(() => window.__songs.map((s) => s.split("/sounds/")[1].replace(".mp3", "")));
        check(heard.length > 0 && heard.every((s) => songs.includes(s)), `${id} brings their own (${heard.join(", ") || "nothing heard"})`);
        await context.close();
    }));
}

/** A duel with the rival has a song of its own when the record is tied or this one can tie it. (The record is written into the server's answers.) */
async function decider() {
    const small = [91152256, 53153481, 17535588, 89091579, 32452818, 9159938, 53375573, 43500484, 40826495, 15025844, 13039848, 85639257, 80770678, 28279543].flatMap((id) => [id, id, id]).slice(0, 40);
    const { you, duelId } = await rivalDuel(browser, { you: small, rival: small, viewport });
    const me = (await you.api("GET", "/api/auth/me")).user.id;
    await Promise.all([[0, 0, false], [1, 0, true], [2, 0, false], [1, 2, true], [2, 2, true]].map(async ([wins, losses, wanted]) => {
        const page = await you.context.newPage();
        page.on("pageerror", (e) => errors.push(e.message));
        await page.addInitScript(LISTEN);
        const history = [...Array(wins).fill(me), ...Array(losses).fill("0".repeat(24))].map((winnerId, i) => ({ setName: `Set ${i}`, winnerId, at: new Date(i).toISOString() }));
        let written = 0;
        await page.route(/\/api\/series(\/[0-9a-f]{24})?(\?.*)?$/, async (route) => {
            if (route.request().method() !== "GET") return route.continue();
            const res = await route.fetch();
            const body = JSON.parse(await res.text(), (k, v) => (k === "matchHistory" ? (written++, history) : v));
            await route.fulfill({ response: res, json: body });
        });
        await page.goto(`${BASE}/duel/?id=${duelId}`, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(5000);
        await (phone ? page.touchscreen.tap(5, 300) : page.mouse.click(5, 300));
        await page.waitForTimeout(5000);
        const heard = await page.evaluate(() => window.__songs.map((s) => s.split("/sounds/")[1]));
        check(written > 0 && heard.length === 1 && (heard[0] === "duel/the-last-stand.mp3") === wanted && heard[0].startsWith("duel/"), `at ${wins}-${losses} ${wanted ? "the decider's song" : "a duel's usual songs"} (${heard.join(", ") || "nothing heard"})`);
        await page.close();
    }));
}

try {
    const only = process.env.ONLY; // "menu", "duel", "rivals" or "decider": just that part
    for (const r of await Promise.allSettled([(!only || only === "menu") && menu(), (!only || only === "duel") && duel(), (!only || only === "rivals") && rivals(), (!only || only === "decider") && decider()])) if (r.status === "rejected") check(false, r.reason?.message ?? String(r.reason));
    check(errors.length === 0, `no page errors ${errors.join(" | ")}`);
} finally {
    await browser.close();
}
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
