// The picture a shared link shows (public/link-preview.jpg): the title on the game's own wall. Needs the dev server, for its fonts.
//   node scripts/link-picture.mjs      (from web/)
import { BASE, launchBrowser } from "./drivers/_lib.mjs";

const browser = await launchBrowser(), page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto(`${BASE}/terms/`, { waitUntil: "load" });
await page.evaluate(async () => {
    const at = document.createElement("div");
    at.id = "link-picture";
    at.innerHTML = `<style>
        #link-picture { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-content: center; justify-items: center; text-align: center; background: radial-gradient(ellipse at center, rgba(12, 6, 2, .5), rgba(8, 4, 2, .1) 60%, rgba(8, 4, 2, .6)), url(/ui/walls/bg-wall.webp) center / cover; }
        #link-picture small { font: 700 27px var(--font-inter); letter-spacing: .24em; text-transform: uppercase; color: #e6d3a3; text-shadow: 0 2px 8px #000; }
        #link-picture b { margin: 14px 0 20px; font: 900 104px/1.1 var(--font-cinzel); font-variant: small-caps; letter-spacing: .03em; color: transparent; background: linear-gradient(#fff3c4, #e9c55e 45%, #a87a1f); -webkit-background-clip: text; background-clip: text; filter: drop-shadow(0 4px 10px #000); }
        #link-picture i { width: 420px; height: 2px; background: linear-gradient(90deg, transparent, #e0b54f, transparent); }
        #link-picture p { margin-top: 26px; font: 600 33px/1.4 var(--font-inter); color: #fff6df; text-shadow: 0 2px 8px #000, 0 0 2px #000; }
    </style><small>The road through history</small><b>Progression Road</b><i></i><p>Open packs in order. Build decks. Duel.<br>Free in your browser</p>`;
    document.body.append(at);
    const wall = new Image();
    wall.src = "/ui/walls/bg-wall.webp";
    await wall.decode();
    await document.fonts.ready;
});
await page.waitForTimeout(500);
await page.screenshot({ path: "public/link-preview.jpg", type: "jpeg", quality: 84 });
await browser.close();
