// Packs the versus plate's Blender renders (tools/blender/render_versus.py writes
// PNGs to tools/blender/out/versus) into the WebP files the site serves, in
// public/ui/versus: the plate, the medallion rims and coin faces, the "VS", and
// the sockets and gems that count a match's games.
//
//   node scripts/images/versus-art.mjs

import { mkdirSync, readdirSync, statSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import sharp from "sharp";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "../..");
const SRC = join(WEB, "../tools/blender/out/versus");
const OUT = join(WEB, "public/ui/versus");
mkdirSync(OUT, { recursive: true });

let bytes = 0;
for (const file of readdirSync(SRC).filter((f) => f.endsWith(".png"))) {
    const name = file.replace(/\.png$/, "");
    const out = join(OUT, `${name}.webp`);
    // "VS" is rendered on a wide canvas: cut it to the letters
    const img = name === "vs" ? sharp(join(SRC, file)).trim() : sharp(join(SRC, file));
    await img.webp({ quality: 86, alphaQuality: 90, effort: 6 }).toFile(out);
    const size = statSync(out).size;
    bytes += size;
    console.log(`${name}: ${Math.round(size / 1024)} KB`);
}
console.log(`Total ${Math.round(bytes / 1024)} KB`);
