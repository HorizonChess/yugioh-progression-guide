// Clears background left behind inside a sprite: the white showing in the gaps an arm or the hair closes off,
// which cutting from the outside never reaches. Each gap is named by a point in it, so white that belongs to the
// drawing (a jacket's lining, the eyes) is left alone. The gap's edge, white blended into the black outline, is
// turned back into outline at part opacity, so no pale rim stays.
//
//   node scripts/images/clear-sprite-gaps.mjs public/sprites/yugi_sad_guide.webp 165,353 [x,y ...]
import { readFileSync } from "fs";
import sharp from "sharp";

const [file, ...points] = process.argv.slice(2);
const { data, info: { width, height } } = await sharp(readFileSync(file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const WHITE = 236, RIM = 3;
const least = (i) => Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
const around = (i) => [i % width ? i - 1 : -1, (i + 1) % width ? i + 1 : -1, i - width, i + width].filter((j) => j >= 0 && j < width * height);

const gap = new Set();
for (const point of points) {
    const [x, y] = point.split(",").map(Number), seed = y * width + x;
    if (!(least(seed) > WHITE && data[seed * 4 + 3] > 128)) throw new Error(`${point} isn't white`);
    const queue = [seed], before = gap.size;
    gap.add(seed);
    while (queue.length) for (const j of around(queue.pop())) if (!gap.has(j) && data[j * 4 + 3] > 0 && least(j) > WHITE) gap.add(j), queue.push(j);
    console.log(`${point}: ${gap.size - before} pixels`);
}

// The rim, outward from the gap, for as long as it keeps getting darker (into the outline, never past it).
const rim = new Set();
let edge = [...gap];
for (let step = 0; step < RIM; step++) {
    const next = [];
    for (const i of edge) for (const j of around(i)) if (!gap.has(j) && !rim.has(j) && data[j * 4 + 3] > 0 && least(j) > 24 && least(j) < least(i)) rim.add(j), next.push(j);
    edge = next;
}
for (const i of rim) {
    const opacity = 1 - least(i) / 255;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.max(0, Math.min(255, Math.round((data[i * 4 + c] - 255 * (1 - opacity)) / opacity)));
    data[i * 4 + 3] = Math.round(data[i * 4 + 3] * opacity);
}
for (const i of gap) data.fill(0, i * 4, i * 4 + 4);
await sharp(data, { raw: { width, height, channels: 4 } }).webp({ quality: 92, alphaQuality: 100 }).toFile(file);
