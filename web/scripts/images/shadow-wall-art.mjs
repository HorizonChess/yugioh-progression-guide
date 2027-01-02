// The campaign's wall as a shadow match lights it (src/lib/shadow-mist.ts shows it where the mist is): painted with Gemini over
// our own wall ("the exact same wall ... every carving lit from inside by violet magic"), so the two line up.
//   node scripts/images/shadow-wall-art.mjs <render> <bg-wall|bg-wall-phone>
import sharp from "sharp";

const [render, name] = process.argv.slice(2);
const path = (n) => decodeURIComponent(new URL(`../../public/ui/walls/${n}.webp`, import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"));
const { width, height } = await sharp(path(name)).metadata();
const info = await sharp(render).resize(width, height, { fit: "fill" }).webp({ quality: 72 }).toFile(path(`${name}-lit`));
console.log(name, width, height, Math.round(info.size / 1024), "KB");
