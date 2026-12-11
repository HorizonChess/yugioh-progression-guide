// Cards that move many Deck cards at once, or turn the Deck over, against a rival the driver plays
// itself (_rival.mjs), so each happens for sure:
//  1. The rival mills 3 with Charge of the Light Brigade: three cards fly off their Deck, one after
//     another, and their Graveyard grows by 4 (the three, then Charge itself).
//  2. The rival's Convulsion of Nature turns both Decks over: each Deck shows its top card.
//
//   npm run test-server -w @ygo/api
//   node web/scripts/drivers/duel-mill-swap.mjs          (PHONE=1 for a phone; up to 12 minutes: the
//   rival plays at a human pace, and each card comes when it is drawn)

import { BASE, launchBrowser, outPath } from "./_lib.mjs";
import { activate, rivalDuel } from "./_rival.mjs";

const phone = process.env.PHONE === "1";
const tag = phone ? "phone" : "desktop";
let failures = 0;
const check = (ok, label) => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
    if (!ok) failures++;
};

const CHARGE = 94886282, LYLA = 22624373, CONVULSION = 62966332;
const MONSTERS = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 89631139, 28279543, 9159938, 53375573, 36996508, 43500484, 40826495, 15025844, 41392891];
const filler = (n) => Array.from({ length: n }, (_, i) => MONSTERS[i % MONSTERS.length]);

const browser = await launchBrowser();
const errors = [];
let game;
try {
    const { you, rival, duelId } = await rivalDuel(browser, {
        you: filler(40),
        rival: [CHARGE, CHARGE, CHARGE, LYLA, LYLA, LYLA, CONVULSION, CONVULSION, CONVULSION, ...filler(31)],
        viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    });
    const page = you.page;
    page.on("pageerror", (e) => errors.push(e.message));
    // A timeline kept by the page itself: every card that flies off a Deck (when, and from which Deck,
    // by where it starts), and the rival's Graveyard count every 100 ms.
    await page.addInitScript(() => {
        window.__ghosts = [];
        window.__graves = [];
        const rivalGrave = () => {
            const deck = document.querySelector('[data-pile="opp:deck"]');
            const gy = document.querySelector('[data-pile="opp:grave"]');
            return deck && gy ? Number(gy.getAttribute("aria-label").match(/: (\d+)/)?.[1] ?? 0) : null;
        };
        setInterval(() => {
            const n = rivalGrave();
            if (n !== null && window.__graves.at(-1)?.n !== n) window.__graves.push({ at: Date.now(), n });
        }, 100);
        new MutationObserver((list) => {
            for (const m of list) for (const n of m.addedNodes) {
                if (!(n instanceof HTMLElement) || !n.classList.contains("df-ghost")) continue;
                const arena = document.querySelector(".df-arena").getBoundingClientRect();
                const from = ["me", "opp"].find((s) => {
                    const d = document.querySelector(`[data-pile="${s}:deck"]`)?.getBoundingClientRect();
                    return d && Math.abs(d.left - arena.left - parseFloat(n.style.left)) < 2 && Math.abs(d.top - arena.top - parseFloat(n.style.top)) < 2;
                });
                window.__ghosts.push({ at: Date.now(), from });
            }
        }).observe(document, { childList: true, subtree: true });
    });

    // When the rival plays each card (the same clock as the page's: one machine).
    let chargedAt = 0, convulsedAt = 0;
    game = await rival.play(duelId, (p) => {
        const c = !chargedAt && activate(p, CHARGE);
        if (c) { chargedAt = Date.now(); return c; }
        const v = !convulsedAt && activate(p, CONVULSION);
        if (v) { convulsedAt = Date.now(); return v; }
        return null;
    }, { delay: 400 });

    await page.goto(`${BASE}/duel/?id=${duelId}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Rock", exact: true }).click({ timeout: 20000 });
    await rival.api("POST", `/api/duels/${duelId}/pregame`, { rps: "scissors" });
    await page.getByRole("button", { name: "Go first", exact: true }).click({ timeout: 20000 });
    await page.locator(".df-phases").waitFor({ timeout: 30000 });

    const gotIt = page.getByRole("button", { name: "Got it" });
    const end = page.locator('[role="tab"][aria-label="End"]:not([disabled])');
    const pick = page.locator(".df-sheet__list .df-listcard");
    let milledSeen = false, turnedSeen = false, ended = "out of time";
    // Each card is 3 of the rival's 40, drawn when it comes: turns pass (you just end yours) until both have been played.
    const until = Date.now() + 12 * 60000;
    while (Date.now() < until && !(milledSeen && turnedSeen)) {
        if (await page.getByText(/ wins( game \d+)?$/).count()) { ended = "the game ended"; break; }
        await page.waitForTimeout(300);
        // The page shows each step in turn, with its animations, so it can run well behind the rival:
        // what's looked for is any time after the card was played, up to 40 s.
        // 1. Charge: three cards fly off the rival's Deck together, and their Graveyard takes all three at once.
        if (chargedAt && !milledSeen) {
            const { ghosts, graves } = await page.evaluate(() => ({ ghosts: window.__ghosts, graves: window.__graves }));
            const opp = ghosts.filter((g) => g.from === "opp" && g.at > chargedAt);
            const burst = opp.findIndex((g, k) => k + 2 < opp.length && opp[k + 2].at - g.at < 1000);
            const since = graves.filter((g, k) => k > 0 && g.at > chargedAt);
            const jump = since.find((g) => g.n - graves[graves.indexOf(g) - 1].n === 3);
            const late = Date.now() - chargedAt > 40000;
            if ((burst >= 0 && jump) || late) {
                check(burst >= 0, `three cards fly off the rival's Deck, one right after another (${opp.slice(Math.max(burst, 0), Math.max(burst, 0) + 3).map((g) => g.at - chargedAt).join(", ")} ms after Charge)`);
                if (burst < 0 || !jump) console.log("  timeline:", JSON.stringify({ ghosts: ghosts.map((g) => [g.from, g.at - chargedAt]), graves: graves.map((g) => [g.n, g.at - chargedAt]) }));
                const k = jump ? graves.indexOf(jump) : -1;
                check(!!jump, `their Graveyard takes the three at once (${jump ? `${graves[k - 1].n} -> ${jump.n}` : "never"})`);
                // Charge itself follows once it has resolved (and any "Got it" for the card it added).
                let charge = false;
                for (let t = 0; jump && t < 40 && !charge; t++) {
                    if (await gotIt.count()) await gotIt.click().catch(() => {});
                    charge = (await page.evaluate(() => window.__graves)).slice(k + 1).some((g) => g.n === jump.n + 1);
                    if (!charge) await page.waitForTimeout(250);
                }
                check(charge, "then Charge itself");
                await page.screenshot({ path: outPath(`duel-mill-${tag}.png`) });
                milledSeen = true;
            }
        }
        // 2. Convulsion: both Decks turned over, each showing its top card.
        if (convulsedAt && !turnedSeen) {
            const over = await page.evaluate(() => ["me", "opp"].map((s) => /turned over/.test(document.querySelector(`[data-pile="${s}:deck"]`)?.getAttribute("aria-label") ?? "")));
            if (over.every(Boolean) || Date.now() - convulsedAt > 40000) {
                await page.waitForTimeout(800);
                const faces = await page.evaluate(() => ["me", "opp"].map((s) => document.querySelector(`[data-pile="${s}:deck"] .df-pile__back`)?.getAttribute("src") ?? ""));
                check(over.every(Boolean), `both Decks are turned over (${over})`);
                check(faces.every((f) => /\/cards\/\d+/.test(f)), `each shows its top card face up (${faces.join(" | ")})`);
                await page.screenshot({ path: outPath(`duel-convulsion-${tag}.png`) });
                turnedSeen = true;
            }
        }
        if (await gotIt.count()) { await gotIt.click().catch(() => {}); continue; }
        if (await page.getByText("Choose the card to discard").count()) {
            await page.locator(".df-hand__card.is-glow").first().dispatchEvent("click").catch(() => {});
            continue;
        }
        if (await end.count()) { await end.click().catch(() => {}); continue; }
        if (await pick.count()) {
            await pick.first().click().catch(() => {});
            const ok = page.getByRole("button", { name: /^(Confirm|Done|OK)$/ });
            if (await ok.count()) await ok.first().click().catch(() => {});
        }
    }
    if (!(milledSeen && turnedSeen)) console.log(`(stopped: ${ended})`);
    check(!!chargedAt, "the rival played Charge of the Light Brigade");
    check(milledSeen, "the milling was seen");
    check(!!convulsedAt, "the rival played Convulsion of Nature");
    check(turnedSeen, "the turned-over Decks were seen");
    check(errors.length === 0, `no page errors ${errors.join(" | ")}`);
} catch (error) {
    console.log(`FAIL  ${error.message}`);
    failures++;
} finally {
    game?.close();
    await browser.close();
}
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
