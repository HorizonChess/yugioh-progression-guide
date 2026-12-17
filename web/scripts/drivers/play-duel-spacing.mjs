// The "Play the duel" board (/record-match in a duo series): how its parts share the space, on two
// phones and a desktop, in its three looks: a match in progress ("Back to your match with …"),
// no duel yet (the challenge slab), and recording a duel played elsewhere (the two tablets).
// Takes pictures (out/play-<label>-<look>-<screen>.png) and prints the gaps between the parts.
//
//   API_BASE=http://localhost:4000 APP_BASE=http://localhost:3107 node web/scripts/drivers/play-duel-spacing.mjs after
import { BASE, launchBrowser, outPath } from "./_lib.mjs";
import { rivalDuel } from "./_rival.mjs";

const label = process.argv[2] ?? "now";
const MON = [91152256, 85639257, 53153481, 17535588, 89091579, 32452818, 89631139, 28279543, 9159938, 53375573, 36996508, 43500484, 40826495, 15025844];
const deck = Array.from({ length: 40 }, (_, i) => MON[i % MON.length]);
const SCREENS = { phone: { width: 390, height: 844 }, "short-phone": { width: 360, height: 640 }, desktop: { width: 1440, height: 900 } };
const LOOKS = process.env.LOOKS?.split(",") ?? ["match", "challenge", "record"];

let ok = true, n = 0;
const browser = await launchBrowser();
try {
    for (const look of LOOKS) {
        for (const [screen, viewport] of Object.entries(SCREENS)) {
            const tag = (Date.now() + n++).toString(36).slice(-5);
            if (n > 1) await new Promise((r) => setTimeout(r, 13_000)); // the API lets 10 sign-ups through a minute; each look makes 2
            const { you, seriesId } = await rivalDuel(browser, { you: deck, rival: deck, viewport, challenge: look === "match", names: [`Sato ${tag.slice(-3)}`, `Katsuya Jonouchi ${tag.slice(-3)}`], contextOptions: { deviceScaleFactor: 2 } });
            const page = you.page;
            const me = await you.api("GET", "/api/auth/me");
            await page.goto(`${BASE}/favicon.ico`);
            await page.evaluate(([key, id]) => localStorage.setItem(key, id), [`activeSeriesId:${me.user?.id ?? me.id}`, seriesId]);
            await page.goto(`${BASE}/record-match${look === "record" ? "?record=1" : ""}`, { waitUntil: "networkidle" });
            await page.locator(look === "record" ? ".rm-tabs" : ".dl > .dl-btn").waitFor();
            await page.waitForTimeout(800);
            await page.screenshot({ path: outPath(`play-${label}-${look}-${screen}.png`) });
            // The empty space between the parts, top to bottom (px), and whether anything spills out of the board.
            const m = await page.evaluate(() => {
                const r = (s) => document.querySelector(s)?.getBoundingClientRect();
                const board = r(".rm-board"), foe = r(".rm-foe"), home = r(".rm-home"), title = r(".rm-head b");
                const act = document.querySelector(".rm-act");
                const kids = [...(act.querySelector(".dl") ?? act).children].map((e) => e.getBoundingClientRect());
                const top = Math.min(...kids.map((k) => k.top)), bottom = Math.max(...kids.map((k) => k.bottom));
                const column = Math.abs(foe.left - kids[0].left) < foe.width; // stacked (phone) or side by side
                const tops = (s) => [...document.querySelectorAll(s)].map((e) => Math.round(e.getBoundingClientRect().top));
                const level = [".vs .medal", ".vs-deck"].every((s) => { const t = tops(s); return t.length < 2 || Math.abs(t[0] - t[1]) <= 1; });
                return { level, board: Math.round(board.height), aboveAct: column ? Math.round(top - foe.bottom) : null, belowAct: Math.round(board.bottom - bottom), spills: act.scrollHeight > act.clientHeight + 4 || bottom > board.bottom || home.right > title.left - 4 || home.left < board.left };
            });
            if (m.spills || !m.level) ok = false;
            console.log(`${m.spills || !m.level ? "FAIL" : "ok  "}  ${look.padEnd(9)} ${screen.padEnd(11)} ${JSON.stringify(m)}`);
            await you.context.close();
        }
    }
} finally { await browser.close(); }
process.exit(ok ? 0 : 1);
