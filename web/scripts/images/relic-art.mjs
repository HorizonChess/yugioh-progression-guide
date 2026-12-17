// Packs the rewards altar's Blender renders (tools/blender/render_relics.py
// writes PNGs to tools/blender/out) into the WebP files the site serves, in
// public/ui/rewards:
//   <relic>.webp        the still
//   <relic>-open.webp   its opening, when it has one: the frames side by side in
//                       one strip, which rewards.css steps through
//   lock.webp, altar.webp
// and the generated Snatch Steal relic (tools/comfy/picks/snatch.png) as snatch.webp.
//
//   node scripts/images/relic-art.mjs

import { existsSync, mkdirSync, readdirSync, statSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import sharp from "sharp";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "../..");
const SRC = join(WEB, "../tools/blender/out");
const OUT = join(WEB, "public/ui/rewards");
mkdirSync(OUT, { recursive: true });

// Snatch Steal's relic is not a Blender model: a generated redraw of the card's scene, cut out (tools/comfy).
const PICKS = join(WEB, "../tools/comfy/picks");
for (const file of readdirSync(PICKS).filter((f) => f.endsWith(".png"))) {
    const out = join(OUT, file.replace(/\.png$/, ".webp"));
    await sharp(join(PICKS, file)).webp({ quality: 86, alphaQuality: 90, effort: 6 }).toFile(out);
    console.log(`${file.replace(/\.png$/, "")}: ${Math.round(statSync(out).size / 1024)} KB (generated)`);
}

const stills = readdirSync(SRC).filter((f) => f.endsWith(".png") && !/_f\d+\.png$/.test(f));
let bytes = 0;
const kb = (file) => {
    const size = statSync(file).size;
    bytes += size;
    return `${Math.round(size / 1024)} KB`;
};
for (const file of stills) {
    const name = file.replace(/\.png$/, "");
    const still = join(OUT, `${name}.webp`);
    await sharp(join(SRC, file)).webp({ quality: 86, alphaQuality: 90, effort: 6 }).toFile(still);
    const frames = [];
    for (let i = 0; existsSync(join(SRC, `${name}_f${String(i).padStart(2, "0")}.png`)); i++) {
        frames.push(join(SRC, `${name}_f${String(i).padStart(2, "0")}.png`));
    }
    let strip = "";
    if (frames.length) {
        const { width, height } = await sharp(frames[0]).metadata();
        const open = join(OUT, `${name}-open.webp`);
        await sharp({ create: { width: width * frames.length, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
            .composite(frames.map((input, i) => ({ input, left: i * width, top: 0 })))
            .webp({ quality: 78, alphaQuality: 85, effort: 6 })
            .toFile(open);
        strip = `, opening ${frames.length} frames ${kb(open)}`;
    }
    console.log(`${name}: ${kb(still)}${strip}`);
}
console.log(`Total ${Math.round(bytes / 1024)} KB`);
