// Three looks for the back/forward arrows, tried on the real screens (nothing in the app changes).
//   node scripts/prototypes/arrows/shoot.mjs   → scripts/drivers/out/arrows-<style>-<screen>.png
import { BASE, STORE_KEY, launchBrowser, makeSave, outPath, reward, seedStorage } from "../../drivers/_lib.mjs";

const grad = (id, stops, v = "0 0 0 1") => { const [x1, y1, x2, y2] = v.split(" "); return `<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("")}</linearGradient>`; };
const reset = ".nav-arrow{background:none!important;border:0!important;box-shadow:none!important;padding:0!important;border-radius:0!important;overflow:visible} .nav-arrow svg{width:100%!important;height:100%!important;overflow:visible;filter:none!important}";
const STYLES = {
    now: null,
    // 1: a solid gold arrowhead, cut in facets, with no box round it.
    "1-arrowhead": {
        css: `${reset} .nav-arrow{width:34px!important;height:54px!important} .nav-arrow--lg{width:46px!important;height:76px!important} .nav-arrow svg{filter:drop-shadow(0 4px 5px rgba(0,0,0,.85)) drop-shadow(0 0 9px rgba(255,196,80,.35))!important}`,
        svg: `<svg viewBox="0 0 46 76"><defs>${grad("a1", [[0, "#fff3c0"], [0.5, "#eec35a"], [1, "#b98324"]])}${grad("a2", [[0, "#b27c22"], [0.6, "#7b4f10"], [1, "#4d2f07"]])}${grad("a3", [[0, "#ffe9a8"], [1, "#8a5a14"]])}</defs>
          <path d="M5 3 43 38 5 73 15 38Z" fill="#2a1804" stroke="#1a0e02" stroke-width="5" stroke-linejoin="round"/>
          <path d="M5 3 43 38 15 38Z" fill="url(#a1)"/><path d="M5 73 43 38 15 38Z" fill="url(#a2)"/>
          <path d="M5 3 43 38 5 73 15 38Z" fill="none" stroke="url(#a3)" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
    },
    // 2: a round medallion: the − and + of the pack counter.
    "2-medallion": {
        css: `${reset} .nav-arrow{width:46px!important;height:46px!important} .nav-arrow--lg{width:66px!important;height:66px!important} .nav-arrow svg{filter:drop-shadow(0 5px 7px rgba(0,0,0,.75))!important}`,
        svg: `<svg viewBox="0 0 66 66"><defs>${grad("b1", [[0, "#ffe9a6"], [0.45, "#d3a03c"], [1, "#7a5214"]])}${grad("b2", [[0, "#6d4710"], [1, "#f0cb6c"]])}<radialGradient id="b3" cx=".5" cy=".3" r=".8"><stop offset="0" stop-color="#43321a"/><stop offset=".6" stop-color="#1c140a"/><stop offset="1" stop-color="#0c0804"/></radialGradient>${grad("b4", [[0, "#fff0b4"], [1, "#e0a93c"]])}</defs>
          <circle cx="33" cy="33" r="32" fill="url(#b1)"/><circle cx="33" cy="33" r="26.5" fill="url(#b2)"/><circle cx="33" cy="33" r="24.5" fill="url(#b3)"/>
          <path d="M28 21 40 33 28 45" fill="none" stroke="#000" stroke-opacity=".6" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" transform="translate(0 1.6)"/>
          <path d="M28 21 40 33 28 45" fill="none" stroke="url(#b4)" stroke-width="5.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    },
    // 3: an upright gold cartouche with the arrow pressed into it: the Open Packs buttons.
    "3-cartouche": {
        css: `${reset} .nav-arrow{width:38px!important;height:58px!important} .nav-arrow--lg{width:54px!important;height:84px!important} .nav-arrow svg{filter:drop-shadow(0 6px 7px rgba(0,0,0,.7))!important}`,
        svg: `<svg viewBox="0 0 54 84"><defs>${grad("c1", [[0, "#f7dc96"], [0.5, "#c39239"], [1, "#77501a"]])}${grad("c2", [[0, "#5f3d0d"], [1, "#e9c46a"]])}${grad("c3", [[0, "#f3d78c"], [0.55, "#d6a94f"], [1, "#b07f2e"]])}</defs>
          <rect x="1" y="1" width="52" height="82" rx="26" fill="url(#c1)" stroke="#3a2405" stroke-width="1"/>
          ${Array.from({ length: 30 }, (_, i) => { const t = i / 30 * 148, a = t; let x, y, r; const top = 26, h = 30, R = 22.3; const arc = Math.PI * R, per = 2 * arc + 2 * h; let s = a / 148 * per; if (s < h) { x = 27 + R; y = top + 1 + s; r = 90; } else if (s < h + arc) { const q = (s - h) / R; x = 27 + R * Math.cos(q); y = top + 1 + h + R * Math.sin(q); r = q * 57.3 + 90; } else if (s < 2 * h + arc) { x = 27 - R; y = top + 1 + h - (s - h - arc); r = 270; } else { const q = Math.PI + (s - 2 * h - arc) / R; x = 27 + R * Math.cos(q); y = top + 1 + R * Math.sin(q); r = q * 57.3 + 90; } return `<path transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${r.toFixed(0)})" d="M-1.6 -1.5V1.5M1.6 -1.5V1.5" stroke="#5a390b" stroke-width="1" opacity=".75"/>`; }).join("")}
          <rect x="8.5" y="8.5" width="37" height="67" rx="18.5" fill="url(#c2)"/><rect x="10.5" y="10.5" width="33" height="63" rx="16.5" fill="url(#c3)"/>
          <path d="M22.5 29 34 42 22.5 55" fill="none" stroke="#fff1c0" stroke-opacity=".75" stroke-width="5.4" stroke-linecap="round" stroke-linejoin="round" transform="translate(0 1.5)"/>
          <path d="M22.5 29 34 42 22.5 55" fill="none" stroke="#3a2405" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    },
};
const dress = async (page, style) => {
    if (!style) return;
    await page.addStyleTag({ content: style.css });
    await page.evaluate((svg) => document.querySelectorAll(".nav-arrow").forEach((b) => {
        const prev = /M15/.test(b.querySelector("path").getAttribute("d"));
        b.innerHTML = svg;
        if (prev) b.firstElementChild.style.transform = "scaleX(-1)";
    }), style.svg);
};
const save = makeSave({ currentSetIndex: 3, collection: { "89631139_LOB_Ultra Rare": 1, "46986414_LOB_Ultra Rare": 1, "91152256_LOB_Common": 3 }, rewards: ["pity-packs", "ban", "snatch-steal"].map((p) => reward({ prizeId: p, wonFromSetIndex: 1 })) });
const browser = await launchBrowser();
await Promise.all(Object.entries(STYLES).map(async ([name, style]) => {
    for (const [screen, path, viewport] of [["campaign", "/timeline/", { width: 1280, height: 720 }], ["rewards", "/rewards/", { width: 390, height: 844 }], ["card", "/collection/", { width: 390, height: 844 }]]) {
        const phone = viewport.width < 600, page = await browser.newPage({ viewport, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
        await seedStorage(page, { [STORE_KEY]: JSON.stringify({ saves: [save], activeSaveId: save.id }), "ygo-guide": "off" });
        await page.goto(BASE + path, { waitUntil: "networkidle" });
        if (screen === "card") { await page.locator('img[src*="/cards/46986414"]').first().click(); await page.locator(".closeup__nav").first().waitFor(); }
        await page.waitForTimeout(900);
        if (screen === "rewards") { await page.locator(".rw-arrow--next").click(); await page.waitForTimeout(600); }
        await dress(page, style);
        await page.waitForTimeout(200);
        await page.screenshot({ path: outPath(`arrows-${name}-${screen}.png`) });
        await page.close();
    }
}));
await browser.close();
