/*
 * How loud the game gets: every sound effect alone, then the busiest moments with music under them, as measured where each audio
 * output leaves the page. The outputs add up in the phone, so their sum is what must stay under 1 (past it, a speaker crackles).
 *   node scripts/drivers/loudness.mjs       (from web/, with the web dev server running; about 40 s)
 */
import { build } from "esbuild";
import { chromium } from "playwright";
const entry = `export { sfx, unlockSound, duelSound } from "@/components/duel/sfx"; export { Sfx } from "@/components/packs/stage/fx";
export { uiMoment, uiSound } from "@/lib/ui-sound"; export { playMusic, musicUnder } from "@/lib/music";`;
const { outputFiles } = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: "ts" }, bundle: true, write: false, format: "iife", globalName: "S", tsconfig: "tsconfig.json", define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" } });
const b = await chromium.launch({ channel: process.env.PW_CHANNEL, args: ["--autoplay-policy=no-user-gesture-required"] });
const base = process.env.APP_BASE ?? "http://localhost:3000";
async function page(phone) {
    const p = await (await b.newContext(phone ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } } : {})).newPage();
    await p.addInitScript(() => {
        // Every output passes through a meter: the peak of each block, by when it was played.
        window.meters = new Map();
        const connect = AudioNode.prototype.connect;
        AudioNode.prototype.connect = function (to, ...rest) {
            if (!(to instanceof AudioDestinationNode)) return connect.call(this, to, ...rest);
            const m = to.context.createScriptProcessor(1024, 2, 2), blocks = [];
            window.meters.set(to.context, blocks);
            m.onaudioprocess = (e) => {
                let peak = 0;
                for (let c = 0; c < 2; c++) { const i = e.inputBuffer.getChannelData(c), o = e.outputBuffer.getChannelData(c); o.set(i); for (const x of i) peak = Math.max(peak, Math.abs(x)); }
                blocks.push([performance.now(), peak]);
            };
            connect.call(this, m);
            connect.call(m, to);
            return to;
        };
        // In 50 ms steps: the outputs' peaks added up.
        window.loudest = (from) => {
            const sum = new Map();
            for (const blocks of window.meters.values()) {
                const mine = new Map();
                for (const [t, v] of blocks) if (t >= from) { const k = Math.floor(t / 50); mine.set(k, Math.max(mine.get(k) ?? 0, v)); }
                for (const [k, v] of mine) sum.set(k, (sum.get(k) ?? 0) + v);
            }
            return Math.max(0, ...sum.values());
        };
    });
    await p.goto(base + "/terms/", { waitUntil: "load" });
    await p.addScriptTag({ content: outputFiles[0].text + ";window.S=S" });
    await p.evaluate(async () => { S.unlockSound(); dispatchEvent(new Event("pointerdown")); S.Sfx.unlock(); S.uiSound("tap"); await new Promise((r) => setTimeout(r, 1200)); });
    return p;
}
const ALONE = {
    duel: ["summon", "impact", "shatter", "activate", "turn", "win", "lose", "turnUp", "whoosh", "windup", "set", "shuffle"].map((n) => [n, `S.sfx.${n}(true)`]),
    packs: [["tear", "S.Sfx.tear()"], ["thump", "S.Sfx.thump()"], ["flip", "S.Sfx.flip()"], ["deal", "S.Sfx.deal()"], ["rise", "S.Sfx.rise()"], ...["Rare", "Super", "Ultra", "Secret"].map((r) => ["reveal " + r, `S.Sfx.reveal("${r}")`])],
    app: ["victory", "defeat", "prize", "relic", "start"].map((n) => [n, `S.uiMoment("${n}")`]),
};
const BUSY = {
    "music alone": ["", "duel"],
    "duel: a big attack, two cards shatter": ["S.sfx.impact(true);S.sfx.shatter();S.sfx.shatter();S.sfx.lpCount();S.sfx.damage()", "duel"],
    "duel: three summons at once": ["S.sfx.summon();S.sfx.summon();S.sfx.summon();S.sfx.activate()", "duel"],
    "packs: an Ultra lands": ['S.Sfx.reveal("Ultra");S.Sfx.thump();S.Sfx.flip();S.Sfx.deal()', "menu"],
    "app: a victory is recorded": ['S.uiMoment("victory");S.uiSound("confirm")', "menu"],
};
const run = (p, code, ms) => p.evaluate(async ([code, ms]) => { const t = performance.now(); (0, eval)(code); await new Promise((r) => setTimeout(r, ms)); return window.loudest(t); }, [code, ms]);
const out = [];
// The music dips under big sounds, a run of them included, and is back after. (On a steady tone in the song's place: a song gets louder and softer by itself.)
const RATE = 22050, tone = Buffer.alloc(44 + RATE * 2 * 30);
tone.write("RIFF", 0); tone.writeUInt32LE(tone.length - 8, 4); tone.write("WAVEfmt ", 8); tone.writeUInt32LE(16, 16); tone.writeUInt16LE(1, 20); tone.writeUInt16LE(1, 22);
tone.writeUInt32LE(RATE, 24); tone.writeUInt32LE(RATE * 2, 28); tone.writeUInt16LE(2, 32); tone.writeUInt16LE(16, 34); tone.write("data", 36); tone.writeUInt32LE(tone.length - 44, 40);
for (let i = 0; i < RATE * 30; i++) tone.writeInt16LE(Math.round(Math.sin((i / RATE) * 2 * Math.PI * 440) * 16000), 44 + i * 2);
const dips = (async () => {
    const p = await page(false);
    await p.route("**/sounds/**/*.mp3", (route) => route.fulfill({ body: tone, contentType: "audio/wav" }));
    await p.evaluate(() => S.playMusic("duel"));
    await p.waitForTimeout(2500);
    const level = (ms) => p.evaluate(async (ms) => { const t = performance.now(); await new Promise((r) => setTimeout(r, ms)); const all = [...window.meters.values()].flatMap((m) => m.filter(([at]) => at >= t).map(([, v]) => v)).filter((v) => v > 0.001); return all.reduce((a, v) => a + v, 0) / all.length; }, ms);
    const before = await level(2500);
    await p.evaluate(() => { for (let i = 0; i < 6; i++) setTimeout(() => S.musicUnder(0.6), i * 350); });
    await p.waitForTimeout(400);
    const during = await level(1700);
    await p.waitForTimeout(2200);
    const after = await level(2500);
    out.push(`${during < before * 0.7 && after > before * 0.75 ? "PASS" : "FAIL"}  the music dips and comes back: ${[before, during, after].map((v) => v.toFixed(3)).join(" > ")}`);
})();
await Promise.all([
    dips,
    ...Object.entries(ALONE).map(async ([where, list]) => {
        const p = await page(false);
        const got = [];
        for (const [name, code] of list) got.push(`${name} ${(await run(p, code, 1500)).toFixed(2)}`);
        out.push(`${where}, each alone: ${got.join(", ")}`);
    }),
    ...[false, true].map(async (phone) => {
        for (const place of ["duel", "menu"]) {
            const p = await page(phone);
            const ok = await p.evaluate((place) => S.playMusic(place), place);
            await p.waitForTimeout(2500);
            for (const [name, [code, where]] of Object.entries(BUSY)) if (where === place) {
                let most = 0;
                for (let i = 0; i < 3; i++) most = Math.max(most, await run(p, code, 2200));
                out.push(`${most < 1 ? "PASS" : "FAIL"}  ${phone ? "phone" : "desktop"}, ${name}: ${most.toFixed(2)}${ok ? "" : " (NO MUSIC)"}`);
            }
        }
    }),
]);
console.log(out.sort().join("\n"));
await b.close();
if (out.some((l) => l.startsWith("FAIL"))) process.exitCode = 1;
