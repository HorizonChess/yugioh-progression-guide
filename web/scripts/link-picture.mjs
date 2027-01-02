// The picture a shared link shows (public/link-cards.jpg): the app logo's face-down card, fanned, over the title, on the game's
// own wall. Chats show it whole or cut to its middle square, so everything that matters stays inside that square. Needs the dev
// server, for its fonts. A new picture gets a new name (here and in app/layout.tsx): chats keep the old one by its address.
//   node scripts/link-picture.mjs      (from web/)
import { readFileSync } from "node:fs";
import { BASE, launchBrowser, outPath } from "./drivers/_lib.mjs";

const HOST = process.env.NEXT_PUBLIC_IMAGE_HOST || "https://pub-9397530dccf24d04a56c8eafb6e3edd0.r2.dev", FILE = "public/link-cards.jpg";
// (The same card as the app's icon: scripts/images/app-icons.mjs.)
const back = `data:image/jpeg;base64,${Buffer.from(await (await fetch(`${HOST}/cards/back_high.jpg`)).arrayBuffer()).toString("base64")}`;
const browser = await launchBrowser(), page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto(`${BASE}/terms/`, { waitUntil: "load" });
await page.evaluate(async (card) => {
    const at = document.createElement("div");
    at.id = "link-picture";
    at.innerHTML = `<style>
        #link-picture { position: fixed; inset: 0; z-index: 2147483647; overflow: hidden; background: radial-gradient(ellipse 46% 62% at 50% 36%, rgba(255, 186, 74, .42), transparent 75%), radial-gradient(ellipse 75% 95% at 50% 42%, rgba(38, 20, 52, .35), rgba(8, 4, 12, .88)), url(/ui/walls/bg-wall.webp) center / cover; }
        #link-picture img { position: absolute; left: 50%; top: 34px; width: 254px; height: 370px; margin-left: -127px; border-radius: 11px; transform-origin: 50% 125%; transform: rotate(var(--r)); box-shadow: 0 0 0 1.5px rgba(0, 0, 0, .55), 0 16px 34px rgba(0, 0, 0, .8), 0 0 46px rgba(255, 170, 60, .3); filter: brightness(var(--l)) saturate(1.1); }
        #link-picture div { position: absolute; inset: auto 0 0; height: 330px; background: linear-gradient(transparent, rgba(8, 4, 10, .93) 48%); }
        #link-picture p { position: absolute; inset: auto 0 38px; margin: 0; display: grid; justify-items: center; }
        #link-picture b { font-family: var(--font-cinzel); font-weight: 900; text-transform: uppercase; line-height: 1; color: transparent; background: linear-gradient(#fffbe2, #f3cf63 48%, #b98522); -webkit-background-clip: text; background-clip: text; filter: drop-shadow(0 3px 3px #000) drop-shadow(0 0 18px #000); white-space: nowrap; }
        #link-picture .a { font-size: 64px; }
        #link-picture .b { font-size: 138px; }
    </style>
    <img src="${card}" style="--r:-17deg;--l:.95"><img src="${card}" style="--r:17deg;--l:.95"><img src="${card}" style="--r:0deg;--l:1.3">
    <div></div><p><b class="a">Progression</b><b class="b">Road</b></p>`;
    document.body.append(at);
    const wall = new Image();
    wall.src = "/ui/walls/bg-wall.webp";
    await Promise.all([wall, ...at.querySelectorAll("img")].map((i) => i.decode()));
    await document.fonts.ready;
}, back);
await page.waitForTimeout(500);
const wide = await page.evaluate(() => [...document.querySelectorAll("#link-picture b")].map((b) => Math.round(b.getBoundingClientRect().width)));
console.log("title widths", wide, Math.max(...wide) <= 560 ? "fit the middle square" : "TOO WIDE for the middle square");
await page.screenshot({ path: FILE, type: "jpeg", quality: 86 });
// How chats show it: whole, cut square, and a small thumbnail.
const src = `data:image/jpeg;base64,${readFileSync(FILE).toString("base64")}`;
await page.setViewportSize({ width: 1060, height: 340 });
await page.setContent(`<body style="margin:20px;display:flex;gap:20px;background:#ddd">${[[560, 294], [300, 300], [90, 90]].map(([w, h]) => `<img src="${src}" style="width:${w}px;height:${h}px;object-fit:cover;border-radius:12px">`).join("")}`);
await page.waitForTimeout(200);
await page.screenshot({ path: outPath("link-card-in-chats.png") });
await browser.close();
