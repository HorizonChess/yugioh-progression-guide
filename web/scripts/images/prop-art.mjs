// Packs the duel's die and coin (tools/blender/render_props.py writes PNG
// prototypes to tools/blender/out/props) into the WebP files the site serves,
// in public/ui/duel: the ivory die's six faces square-on, and the eye coin's
// heads (the eye) and tails (the ankh). Each is cut to its own outline.
//
//   node scripts/images/prop-art.mjs

import { mkdirSync, statSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import sharp from "sharp";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "../..");
const SRC = join(WEB, "../tools/blender/out/props");
const OUT = join(WEB, "public/ui/duel");
mkdirSync(OUT, { recursive: true });

const PICKED = { "coin-heads": "coin-eye-heads", "coin-tails": "coin-eye-tails" };
for (let n = 1; n <= 6; n++) PICKED[`die-${n}`] = `die-ivory-face${n}`;

for (const [name, from] of Object.entries(PICKED)) {
    const out = join(OUT, `${name}.webp`);
    const cut = await sharp(join(SRC, `${from}.png`)).trim().toBuffer();
    await sharp(cut).resize(168, 168, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 88, alphaQuality: 92, effort: 6 }).toFile(out);
    console.log(`${name}: ${Math.round(statSync(out).size / 1024)} KB`);
}
