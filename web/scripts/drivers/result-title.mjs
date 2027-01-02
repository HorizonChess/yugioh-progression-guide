// The result's title ("You win game 1!") keeps its line breaks and its room from its first frame to its last.
//   APP_BASE=http://localhost:3000 node scripts/drivers/result-title.mjs      (from web/)
import { BASE, launchBrowser, outPath } from "./_lib.mjs";

const browser = await launchBrowser();
let failures = 0;
for (const [width, height] of [[360, 640], [390, 780], [844, 390], [1440, 900]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(`${BASE}/terms/`, { waitUntil: "load" });
    await page.addStyleTag({ path: "src/components/duel/duel-field.css" });
    for (const text of ["You win game 1!", "Seto Kaiba wins game 2", "You win the match!", "The match is a draw"]) {
        const seen = await page.evaluate(async (said) => {
            document.querySelector("#rt")?.remove();
            const at = document.createElement("div");
            at.id = "rt";
            at.style.cssText = "position:fixed;inset:0;z-index:99999;background:#000";
            at.innerHTML = `<div class="df-result df-result--me"><div class="df-result__stack"><h2 class="df-result__title"></h2><div class="df-result__rule"></div></div></div>`;
            at.querySelector("h2").textContent = said;
            await document.fonts.load(`40px ${getComputedStyle(document.documentElement).getPropertyValue("--font-techno") || "sans-serif"}`).catch(() => undefined);
            document.body.append(at);
            const h = at.querySelector("h2"), heights = [], line = parseFloat(getComputedStyle(h).lineHeight), anim = h.getAnimations()[0], end = anim ? anim.effect.getComputedTiming().endTime : 0;
            anim?.pause();
            for (let i = 0; i <= 40; i++) { if (anim) anim.currentTime = (end * i) / 40 - (i === 40 ? 0.01 : 0); heights.push(Math.round(h.offsetHeight / line)); }
            return heights.filter((x, i) => x !== heights[i - 1]);
        }, text);
        if (seen.length > 1) failures++;
        console.log(`${seen.length > 1 ? "FAIL" : "PASS"}  ${width}x${height} "${text}": lines ${seen.join(" then ")}`);
    }
    if (width === 390) await page.screenshot({ path: outPath("result-title.png") });
    await page.close();
}
await browser.close();
console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);
