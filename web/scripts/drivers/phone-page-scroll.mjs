// On a phone, the page itself never scrolls: only a screen's own lists do. Visits every main
// screen on a touch phone and checks that nothing reaches past the screen's edges (which is what
// lets a finger drag the whole app an inch off), that the document cannot be scrolled even when
// asked to, that it stays put after a card inside a list is brought into view, and that the page
// cannot be zoomed (a page left slightly zoomed can be dragged about in every direction).
//
//   PW_CHANNEL=chrome APP_BASE=http://localhost:3107 node scripts/drivers/phone-page-scroll.mjs

import { BASE, STORE_KEY, launchBrowser, makeSave, seedStorage } from "./_lib.mjs";

const PHONE = { width: 412, height: 780 };
const ROUTES = ["/timeline", "/packs", "/collection", "/deck-builder", "/bots-arena", "/record-match", "/rewards", "/menu"];

const browser = await launchBrowser();
let ok = true;
try {
    const context = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await context.addInitScript(() => localStorage.setItem("ygo-guide", "off"));
    const page = await context.newPage();
    const save = makeSave();
    await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }) });
    for (const route of ROUTES) {
        await page.goto(`${BASE}${route}`, { waitUntil: "networkidle" });
        await page.waitForTimeout(900);
        const m = await page.evaluate(async () => {
            const d = document.documentElement;
            // what reaches past the screen, deepest first (a parent that is only big because of its child is left out)
            const past = [...document.body.querySelectorAll("*")].filter((e) => {
                const r = e.getBoundingClientRect();
                if (!r.width || !r.height) return false;
                if (getComputedStyle(e).position === "fixed") return false;
                for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
                    if (getComputedStyle(p).overflow !== "visible") return false; // clipped by its own scroller
                }
                return r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.left < -1 || r.top < -1;
            }).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(" ")[0]}`).slice(0, 4);
            // something inside a list brought into view must not drag the document with it
            const last = [...document.querySelectorAll("main *")].at(-1);
            last?.scrollIntoView({ block: "end" });
            scrollTo(60, 60);
            await new Promise((r) => setTimeout(r, 100));
            const zoomLocked = /maximum-scale=1/.test(document.querySelector("meta[name=viewport]")?.content ?? "") && !/pinch-zoom|auto|manipulation/.test(getComputedStyle(d).touchAction);
            return { zoomLocked, over: [d.scrollWidth - d.clientWidth, d.scrollHeight - d.clientHeight], body: [document.body.scrollWidth - document.body.clientWidth, document.body.scrollHeight - document.body.clientHeight], moved: [scrollX, scrollY, document.body.scrollLeft, document.body.scrollTop], past };
        });
        const bad = !m.zoomLocked || m.over.some((n) => n > 0) || m.body.some((n) => n > 0) || m.moved.some((n) => n !== 0);
        if (bad) ok = false;
        console.log(`${bad ? "FAIL" : "ok  "}  ${route.padEnd(14)} ${JSON.stringify(m)}`);
    }
} finally {
    await browser.close();
}
process.exit(ok ? 0 : 1);
