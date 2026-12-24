// Shared helpers for the Playwright driver scripts in this folder.
//
// These drivers exercise real app flows end-to-end (seed a save into
// localStorage, drive the UI, assert + screenshot) so behaviour can be verified
// in the actual browser — not just via tsc/lint. Run them against a dev server
// on port 3000 (`npm run dev`), from the `web/` directory:
//
//   node scripts/drivers/rewards-ban.mjs
//
// Screenshots land in scripts/drivers/out/ (gitignored). Keep these scripts
// checked in and reuse/extend them rather than rewriting throwaway drivers.

import { chromium } from "playwright";
import { mkdirSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

export const STORE_KEY = "yugioh-progression-saves-v2";
export const BASE = process.env.APP_BASE || "http://localhost:3000";

const HERE = dirname(fileURLToPath(import.meta.url));
export const OUT_DIR = join(HERE, "out");

/**
 * Launch Chromium. Set PW_CHANNEL=chrome (or msedge) to use an installed browser
 * instead of Playwright's own download (`npx playwright install chromium`), and
 * GPU=1 for its graphics chip (WebGPU; with PW_CHANNEL=chrome), GPU=0 for none (WebGPU in software only).
 */
export async function launchBrowser() {
    const browser = await chromium.launch({ ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}), ...(process.env.GPU === "1" ? { args: ["--enable-unsafe-webgpu", "--enable-gpu", "--use-angle=d3d11"] } : process.env.GPU === "0" ? { args: ["--use-webgpu-adapter=swiftshader"] } : {}) });
    // RECORDER=1: what the duel recorder (on in development) catches is printed as it happens, in any driver.
    if (process.env.RECORDER === "1") {
        const newPage = browser.newPage.bind(browser);
        browser.newPage = async (...args) => {
            const page = await newPage(...args);
            page.on("console", (m) => {
                if (m.type() === "warning" && m.text().startsWith("[duel recorder]")) console.log(`  ${m.text()}`);
            });
            return page;
        };
    }
    return browser;
}

/**
 * Replace the app's localStorage with `items` ({ key: string | null }). Seeds from
 * /favicon.ico — same origin, but no app code runs there — because seeding from an
 * app page races its hydration: the page's mount effect can persist its empty
 * initial state over the seed. Navigate to the page under test afterwards.
 */
export async function seedStorage(page, items) {
    await page.goto(`${BASE}/favicon.ico`);
    await page.evaluate((entries) => {
        localStorage.clear();
        for (const [key, value] of entries) if (value != null) localStorage.setItem(key, value);
    }, Object.entries(items));
}

/** Absolute path for a screenshot in out/ (auto-created). */
export function outPath(name) {
    mkdirSync(OUT_DIR, { recursive: true });
    return join(OUT_DIR, name);
}

/**
 * A minimal save slot with sane defaults. Pass `rewards`, `bannedCardIds`, etc.
 * to override. `currentSetIndex` indexes fetchAllSets() (core sets).
 */
export function makeSave(overrides = {}) {
    return {
        id: "test-save",
        name: "Tester",
        currentSetIndex: 30,
        collection: [],
        savedDecks: [],
        rewards: [],
        bannedCardIds: [],
        ...overrides,
    };
}

/**
 * Launch a browser, seed the given save into localStorage, open `route`, and
 * return { browser, page, errors }. `errors` collects console errors for
 * assertions. Remember to `await browser.close()`.
 */
export async function launchSeeded(save, { route = "/rewards", viewport = { width: 1440, height: 950 } } = {}) {
    const browser = await launchBrowser();
    const page = await browser.newPage({ viewport });
    const errors = [];
    page.on("console", (m) => {
        if (m.type() === "error") errors.push(m.text());
    });
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }) });
    await page.goto(`${BASE}${route}`, { waitUntil: "networkidle" });
    return { browser, page, errors };
}

/** Read the (single) seeded save back out of localStorage. */
export async function readSave(page) {
    return page.evaluate((k) => JSON.parse(localStorage.getItem(k)).saves[0], STORE_KEY);
}

/** A reward entry with defaults; override prizeId/status/etc. as needed. */
export function reward(overrides = {}) {
    return {
        id: `rw-${Math.random().toString(36).slice(2, 8)}`,
        prizeId: "wildcard-common",
        wonFromPackName: "Core",
        wonFromSetIndex: 30,
        wonDate: new Date().toISOString(),
        status: "available",
        ...overrides,
    };
}

/**
 * Opens the Bots Arena (/bots-arena/), ending a practice match still open from an earlier run
 * (its banner's "End it"), so a new one can start.
 */
export async function openBotsArena(page) {
    await page.goto(`${BASE}/bots-arena/`, { waitUntil: "networkidle" });
    await page.getByRole("radiogroup", { name: "Opponents" }).waitFor({ timeout: 15000 });
    const end = page.getByRole("button", { name: "End it", exact: true });
    // (The open match is looked up after the page draws.)
    await end.waitFor({ timeout: 2500 }).catch(() => {});
    if (await end.count()) {
        await end.click();
        await end.waitFor({ state: "detached", timeout: 15000 });
    }
}

/**
 * Starts a practice match against the practice bot (it plays a mirror of your deck), in the Bots
 * Arena (open it first): the practice bot is picked and the match is started.
 */
export async function practiceAgainstBot(page) {
    await page.getByRole("radio", { name: "Practice Bot", exact: true }).click();
    await page.getByRole("button", { name: /^Duel the bot/ }).click();
}

/** Starts a solo duel (the opponent only passes its turns), in the Bots Arena (open it first). */
export async function soloDuel(page) {
    await page.getByRole("radio", { name: "Solo", exact: true }).click();
    await page.getByRole("button", { name: "Start a solo duel", exact: true }).click();
}

/**
 * A duel against the bot or the rival is a match that opens on its pregame: throws Rock until
 * rock-paper-scissors is decided, goes first when that's yours to choose (or closes the showdown
 * with Duel! when the bot won: it plays before the game is dealt), and keeps the deck as it is when
 * there's side decking, until the board is up.
 */
export async function throughPregame(page) {
    for (let i = 0; i < 80; i++) {
        if (await page.locator(".df-phases").count()) {
            // (A page loaded again after the bot won and chose: the board plays its showdown, and waits for Duel!.)
            const duel = page.getByRole("button", { name: "Duel!", exact: true });
            await duel.waitFor({ timeout: 1500 }).catch(() => {});
            if (await duel.count()) await duel.click().catch(() => {});
            return;
        }
        for (const name of ["Rock", "Go first", "Keep the deck as it is", "Duel!"]) {
            const button = page.getByRole("button", { name, exact: true });
            if (await button.count()) await button.click({ timeout: 2000 }).catch(() => {});
        }
        await page.waitForTimeout(400);
    }
    throw new Error("the pregame never finished");
}

/**
 * Chooses a card from a list in a duel (a Deck, a Graveyard, a hand shown). On a phone the first
 * tap asks "Select" or "Details" on the card; a wide screen chooses at once.
 */
export async function pickListed(card) {
    await card.click({ timeout: 5000 }).catch(() => {});
    const select = card.page().locator(".df-listcard__ask .df-pop__btn").first();
    if (await select.count()) await select.click({ timeout: 5000 }).catch(() => {});
}
