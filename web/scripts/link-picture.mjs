// The picture a shared link shows (public/link-card.jpg): the title over a road of light, on the game's own wall. Chats show it
// whole or cut to its middle square, so everything that matters stays inside that square. Needs the dev server, for its fonts.
// A new picture gets a new name (here and in app/layout.tsx): chats keep the old one by its address.
//   node scripts/link-picture.mjs      (from web/)
import { BASE, launchBrowser, outPath } from "./drivers/_lib.mjs";

const browser = await launchBrowser(), page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto(`${BASE}/terms/`, { waitUntil: "load" });
await page.evaluate(async () => {
    // The road: slabs that shrink towards the light, each between two heights of a road narrowing to a point.
    const top = 372, bottom = 650, half = (y) => 7 + ((y - top) / (bottom - top)) * 265;
    const rows = Array.from({ length: 13 }, (_, i) => top + (bottom - top) * (i / 12) ** 2.3);
    // Joints between the slabs: across each row, and along it, every other row set over by half a slab.
    const joint = (d, w) => `<path d="${d}" stroke="#1c0d03" stroke-width="${w + 1.5}"/><path d="${d}" transform="translate(0 ${w * 0.8})" stroke="#ffe3a0" stroke-opacity=".5" stroke-width="${w * 0.5}"/>`;
    const slabs = rows.slice(0, -1).map((a, i) => {
        const b = rows[i + 1], w = Math.max(0.4, (b - a) * 0.06), across = i % 2 ? [-1 / 3, 1 / 3] : [-2 / 3, 0, 2 / 3];
        return joint(`M${600 - half(a)} ${a}H${600 + half(a)}`, w) + across.map((x) => joint(`M${600 + x * half(a)} ${a}L${600 + x * half(b)} ${b}`, w)).join("");
    }).join("");
    const road = `M${600 - half(top)} ${top}H${600 + half(top)}L${600 + half(bottom)} ${bottom}H${600 - half(bottom)}Z`;
    const at = document.createElement("div");
    at.id = "link-picture";
    at.innerHTML = `<style>
        #link-picture { position: fixed; inset: 0; z-index: 2147483647; overflow: hidden; background: radial-gradient(ellipse 62% 80% at 50% 45%, rgba(10, 5, 2, .62), rgba(8, 4, 2, .3) 60%, rgba(6, 3, 1, .78)), url(/ui/walls/bg-wall.webp) center / cover; }
        #link-picture svg { position: absolute; inset: 0; }
        #link-picture div { position: absolute; inset: 54px 0 auto; display: grid; justify-items: center; }
        #link-picture b { font-family: var(--font-cinzel); font-weight: 900; text-transform: uppercase; line-height: 1; color: transparent; background: linear-gradient(#fffbe2, #f3cf63 48%, #b98522); -webkit-background-clip: text; background-clip: text; filter: drop-shadow(0 3px 3px #000) drop-shadow(0 0 22px rgba(0, 0, 0, .9)); white-space: nowrap; }
        #link-picture .a { font-size: 64px; }
        #link-picture .b { font-size: 162px; margin-top: 6px; }
    </style>
    <svg viewBox="0 0 1200 630">
        <defs>
            <linearGradient id="slab" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${top}" y2="${bottom}"><stop offset="0" stop-color="#fff3c0"/><stop offset=".3" stop-color="#e0a93c"/><stop offset="1" stop-color="#6b3f10"/></linearGradient>
            <clipPath id="road"><path d="${road}"/></clipPath><filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="16"/></filter>
            <radialGradient id="glow"><stop offset="0" stop-color="#fff6d0"/><stop offset=".2" stop-color="#ffd25e" stop-opacity=".75"/><stop offset="1" stop-color="#ff9d1e" stop-opacity="0"/></radialGradient>
        </defs>
        <ellipse cx="600" cy="${top}" rx="430" ry="150" fill="url(#glow)" opacity=".8"/>
        <path d="${road}" fill="none" stroke="#ffb53a" stroke-width="26" opacity=".4" filter="url(#soft)"/>
        <g clip-path="url(#road)">
            <image href="/ui/walls/bg-stone.webp" x="250" y="330" width="700" height="400" preserveAspectRatio="xMidYMid slice"/>
            <path d="${road}" fill="url(#slab)" style="mix-blend-mode: color-dodge" opacity=".55"/>
            <path d="${road}" fill="url(#slab)" opacity=".42"/>
            ${slabs}
        </g>
        <path d="${road}" fill="none" stroke="#ffe7a0" stroke-width="2.5" opacity=".75"/>
        <ellipse cx="600" cy="${top}" rx="150" ry="26" fill="url(#glow)"/>
    </svg>
    <div><b class="a">Progression</b><b class="b">Road</b></div>`;
    document.body.append(at);
    const wall = new Image();
    wall.src = "/ui/walls/bg-wall.webp";
    await wall.decode();
    await document.fonts.ready;
});
await page.waitForTimeout(500);
const wide = await page.evaluate(() => [...document.querySelectorAll("#link-picture b")].map((b) => Math.round(b.getBoundingClientRect().width)));
console.log("title widths", wide, Math.max(...wide) <= 560 ? "fit the middle square" : "TOO WIDE for the middle square");
await page.screenshot({ path: "public/link-card.jpg", type: "jpeg", quality: 86 });
// How chats show it: whole, cut square, and a small thumbnail.
const jpg = (await import("node:fs")).readFileSync("public/link-card.jpg").toString("base64"), src = `data:image/jpeg;base64,${jpg}`;
await page.setViewportSize({ width: 1060, height: 340 });
await page.setContent(`<body style="margin:20px;display:flex;gap:20px;background:#ddd">${[[560, 294], [300, 300], [90, 90]].map(([w, h]) => `<img src="${src}" style="width:${w}px;height:${h}px;object-fit:cover;border-radius:12px">`).join("")}`);
await page.waitForTimeout(200);
await page.screenshot({ path: outPath("link-card-in-chats.png") });
await browser.close();
