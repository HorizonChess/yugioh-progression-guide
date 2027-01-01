// Packs the title screen's renders (tools/blender/render_title.py and render_flame.py write PNGs to
// tools/blender/out/title and out/flame) into the WebP files the site serves, in public/ui/title: the
// torch-lit hall (the whole wall, and its middle for phones and upright tablets), the beam and the
// collars Press Start hangs by, and the torch's flame as one sheet of frames.
//
//   node scripts/images/title-art.mjs

import { mkdirSync, statSync, existsSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import sharp from "sharp";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "../..");
const SRC = join(WEB, "../tools/blender/out"), OUT = join(WEB, "public/ui/title");
mkdirSync(OUT, { recursive: true });
const report = (name) => console.log(`${name}: ${Math.round(statSync(join(OUT, name)).size / 1024)} KB`);

const webp = { quality: 84, alphaQuality: 92, effort: 6, smartSubsample: true };
await sharp(join(SRC, "title/hall-wide.png")).removeAlpha().webp({ ...webp, quality: 78 }).toFile(join(OUT, "hall-wide.webp"));
// the middle, 5:4: the most an upright screen shows of the wall
const tall = sharp(join(SRC, "title/hall-tall.png")), { width, height } = await tall.metadata();
const w = Math.round((height * 5) / 4);
await tall.removeAlpha().extract({ left: Math.round((width - w) / 2), top: 0, width: w, height }).webp({ ...webp, quality: 78 }).toFile(join(OUT, "hall-tall.webp"));
for (const name of ["beam", "collar"]) await sharp(join(SRC, `title/${name}.png`)).webp(webp).toFile(join(OUT, `${name}.webp`));
["hall-wide.webp", "hall-tall.webp", "beam.webp", "collar.webp"].forEach(report);

// The flame: LOOP frames, the FADE after them blended into the first ones so it repeats without a seam. Light
// on black becomes colour with alpha (the brightest channel), so it lies over the wall without a box.
const LOOP = 48, FADE = 12, COLS = 8;
if (existsSync(join(SRC, "flame/flame_59.png"))) {
    const raw = await Promise.all(Array.from({ length: LOOP + FADE }, (_, i) => sharp(join(SRC, `flame/flame_${String(i).padStart(2, "0")}.png`)).removeAlpha().raw().toBuffer({ resolveWithObject: true })));
    const { width: fw, height: fh } = raw[0].info;
    const cells = raw.slice(0, LOOP).map(({ data }, i) => {
        const late = i < FADE ? raw[LOOP + i].data : null, k = late ? (i + 1) / (FADE + 1) : 1;
        const out = Buffer.alloc(fw * fh * 4);
        for (let p = 0; p < fw * fh; p++) {
            const c = [0, 1, 2].map((ch) => data[p * 3 + ch] * k + (late ? late[p * 3 + ch] * (1 - k) : 0));
            const a = Math.max(...c);
            for (let ch = 0; ch < 3; ch++) out[p * 4 + ch] = a ? Math.min(255, (c[ch] / a) * 255) : 0;
            out[p * 4 + 3] = a < 3 ? 0 : Math.round(a);
        }
        return { input: out, raw: { width: fw, height: fh, channels: 4 }, left: (i % COLS) * fw, top: Math.floor(i / COLS) * fh };
    });
    await sharp({ create: { width: fw * COLS, height: (fh * LOOP) / COLS, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(cells).webp({ quality: 80, alphaQuality: 85, effort: 6 }).toFile(join(OUT, "flame.webp"));
    report("flame.webp");
}
