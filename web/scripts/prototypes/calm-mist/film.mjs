// The shadow run's mist as it was (its shader, read from the commit before) beside two calmer ones, of which B was chosen, with the real
// Rewards screen over them.
//   PW_CHANNEL=chrome API_BASE=... APP_BASE=... node scripts/prototypes/calm-mist/film.mjs [seconds] [stills]   (from web/; needs ffmpeg)
// Writes scripts/drivers/out/calm-mist.mp4, or with `stills` a sheet of moments; prints how much each one moves.
import { createServer } from "node:http";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
import { BASE, launchBrowser, outPath } from "../../drivers/_lib.mjs";
import { signUp } from "../../drivers/_rival.mjs";

const seconds = Number(process.argv[2] ?? 30), stills = process.argv[3] === "stills", FPS = 15, W = 1152, H = 780, JOBS = 3, FROM = 61;
const live = /const FRAGMENT = `([\s\S]*?)`;/.exec(execFileSync("git", ["show", "db6977a:web/src/lib/shadow-mist.ts"], { encoding: "utf8" }))[1];
const swap = (s, a, b) => { if (!(a instanceof RegExp ? a.test(s) : s.includes(a))) throw Error(`not in the shader: ${a}`); return s.replace(a, b); };
/** Slower smoke, a softer light, no flare, and a place for the magic of its own. */
function calm(tide, { smoke, light }) {
    const at = live.indexOf("float tide("), main = live.indexOf("void main()");
    let body = live.slice(main).replace(/\bt \*/g, `${smoke} * t *`);
    body = swap(body, "breath * 1.15)", `breath * ${(1.15 * light).toFixed(3)})`);
    body = swap(body, "breath * .95;", `breath * ${(0.95 * light).toFixed(3)};`);
    return live.slice(0, at) + tide + body;
}
const SLOW_TIDE = `
float tide(float bend, out float front) {
  vec2 screen = size / min(size.x, size.y), from = (gl_FragCoord.xy - .5 * size) / min(size.x, size.y);
  float none = 1.; front = 0.;
  for (int i = 0; i < 2; i++) {
    float at = t / 80. + .5 * float(i), turn = mod(floor(at), 512.), u = fract(at);
    float angle = 6.283 * hash(vec2(turn * 3.7 + 1., float(i) * 9.1 + 4.));
    vec2 way = vec2(cos(angle), sin(angle));
    float far = .5 * dot(abs(way), screen), s = dot(from, way) + bend * .75, head = mix(-far - .9, far + 2.6, u);
    none *= 1. - .85 * smoothstep(head + .3, head - .7, s) * smoothstep(head - 2.1, head - 1., s);
  }
  return 1. - none;
}
`;
const QUIET_GLOW = `
float tide(float bend, out float front) {
  vec2 from = (gl_FragCoord.xy - .5 * size) / min(size.x, size.y);
  front = 0.;
  float own = 6.283 * 1.6 * noise(from * 1.3 + 41.);        // (each part of the wall keeps a time of its own)
  return clamp(.44 + .2 * sin(t * .2 + own) + bend * .35, 0., 1.);
}
`;
const LOOKS = [["Before", live], ["A · Slow tide", calm(SLOW_TIDE, { smoke: 0.35, light: 0.8 })], ["B · Quiet glow", calm(QUIET_GLOW, { smoke: 0.15, light: 0.75 })]];
const PAGE = `<!doctype html><meta charset="utf-8"><style>
body { margin: 0; background: #0b0810; color: #e9d9ad; font: 600 19px Georgia, serif; } #row { display: flex; gap: 18px; padding: 10px 18px; }
.ph { width: 360px; text-align: center; } .ph p { margin: 0 0 8px; } .sc { position: relative; height: 720px; overflow: hidden; border-radius: 18px; } .sc > * { position: absolute; inset: 0; width: 100%; height: 100%; }
.wall { background: url(/public/ui/walls/bg-wall-phone.webp) center/cover; filter: brightness(1.15) contrast(1.15) saturate(1.05); } .dim { background: radial-gradient(ellipse 70% 60% at 50% 40%, rgba(0,0,0,.25), rgba(0,0,0,.72) 100%); }
</style><div id="row"></div>`;
const files = createServer((q, s) => { try { const p = new URL(q.url, "http://x").pathname; if (p === "/") { s.setHeader("content-type", "text/html"); return s.end(PAGE); } s.setHeader("content-type", p.endsWith(".png") ? "image/png" : "image/webp"); s.end(readFileSync(`.${p}`)); } catch { s.statusCode = 404; s.end(); } }).listen(0);
const browser = await launchBrowser();
try {
    const you = await signUp(browser, `Mc${Date.now().toString(36).slice(-6)}`, { width: 360, height: 720 }, { deviceScaleFactor: 2 });
    const { series: { id } } = await you.api("POST", "/api/series", { name: "S", mode: "solo", startSetIndex: 4, packsPerSet: 10, rival: "yami_yugi", shadow: true });
    const me = await you.api("GET", "/api/auth/me"), app = await you.context.newPage();
    await app.addInitScript(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem("ygo-guide", "off"); }, [`activeSeriesId:${(me.user ?? me).id}`, id]);
    await app.goto(`${BASE}/rewards/`);
    await app.getByText("The altar stands empty").waitFor({ timeout: 40000 });
    await app.addStyleTag({ content: "nextjs-portal, .shadow-mist, .wall-torch, .arena-3d, .fixed.z-\\[-1\\] { display: none !important } html, body { background: transparent !important }" });
    await app.waitForTimeout(2000);
    await app.screenshot({ path: outPath("calm-mist-overlay.png"), omitBackground: true });
    const open = async () => {
        const p = await browser.newPage({ viewport: { width: W, height: H } });
        p.on("pageerror", (e) => console.log("ERROR", e.message));
        await p.goto(`http://localhost:${files.address().port}/`);
        await p.evaluate(async (looks) => {
            const pic = new Image(); pic.src = "/public/ui/walls/bg-wall-phone-lit.webp"; await pic.decode();
            const draws = looks.map(([name, fragment]) => {
                const ph = document.createElement("div"); ph.className = "ph";
                ph.innerHTML = `<p>${name}</p><div class="sc"><div class="wall"></div><div class="dim"></div><canvas width="450" height="900"></canvas><img src="/scripts/drivers/out/calm-mist-overlay.png"></div>`;
                document.querySelector("#row").append(ph);
                const gl = ph.querySelector("canvas").getContext("webgl", { premultipliedAlpha: true, preserveDrawingBuffer: true }), pr = gl.createProgram();
                for (const [ty, src] of [[gl.VERTEX_SHADER, "attribute vec2 p; void main(){gl_Position=vec4(p,0.,1.);}"], [gl.FRAGMENT_SHADER, fragment]]) {
                    const s = gl.createShader(ty); gl.shaderSource(s, src); gl.compileShader(s);
                    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(name + gl.getShaderInfoLog(s));
                    gl.attachShader(pr, s);
                }
                gl.linkProgram(pr); gl.useProgram(pr); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
                gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
                const c = gl.getAttribLocation(pr, "p"); gl.enableVertexAttribArray(c); gl.vertexAttribPointer(c, 2, gl.FLOAT, false, 0, 0);
                gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, pic);
                for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
                const u = (x) => gl.getUniformLocation(pr, x); gl.uniform2f(u("size"), 450, 900); gl.uniform2f(u("wall"), pic.naturalWidth, pic.naturalHeight);
                return (t) => { gl.uniform1f(u("t"), t); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.finish(); };
            });
            await Promise.all([...document.images].map((i) => i.decode()));
            window.draw = (t) => draws.forEach((d) => d(t));
        }, LOOKS);
        return p;
    };
    const shot = async (p, t, o = {}) => { await p.evaluate((x) => window.draw(x), FROM + t); return p.screenshot(o); };
    if (stills) {
        const p = await open(), shots = [];
        for (let i = 0; i < 4; i++) shots.push(await sharp(await shot(p, (i * seconds) / 4)).toBuffer());
        await sharp({ create: { width: 2 * W, height: 2 * H, channels: 3, background: "#000" } }).composite(shots.map((input, i) => ({ input, left: (i % 2) * W, top: Math.floor(i / 2) * H }))).png().toFile(outPath("calm-mist-stills.png"));
        // How much the picture changes in a second, per look (mean over the screen, of 255).
        const sums = LOOKS.map(() => 0), pair = async (t) => sharp(await shot(p, t)).greyscale().raw().toBuffer();
        for (let i = 0; i < 12; i++) { const t = i * 7.3, a = await pair(t), b = await pair(t + 1); LOOKS.forEach((_, n) => { let d = 0; for (let y = 50; y < 760; y += 3) for (let x = 18 + n * 378; x < 378 + n * 378; x += 3) d += Math.abs(a[y * W + x] - b[y * W + x]); sums[n] += d / (237 * 120) / 12; }); }
        console.log("change per second:", LOOKS.map(([n], i) => `${n} ${sums[i].toFixed(2)}`).join(" | "));
    } else {
        const dir = outPath("calm-mist-frames"), total = seconds * FPS, t0 = Date.now(); let done = 0;
        mkdirSync(dir, { recursive: true });
        await Promise.all(Array.from({ length: JOBS }, async (_, j) => { const p = await open(); for (let i = j; i < total; i += JOBS) { await shot(p, i / FPS, { path: `${dir}/${String(i).padStart(5, "0")}.jpg`, type: "jpeg", quality: 92 }); if (++done % 90 === 0) console.log(`${done}/${total} frames, ${Math.round((Date.now() - t0) / 1000)} s`); } }));
        execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", `${dir}/%05d.jpg`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-movflags", "+faststart", outPath("calm-mist.mp4")]);
        rmSync(dir, { recursive: true });
    }
} finally { await browser.close(); files.close(); }
