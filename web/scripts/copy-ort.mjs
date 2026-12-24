// Copies ONNX Runtime's WebAssembly files (the trained hard bot's runtime, src/lib/duel/net-bot.ts) into
// public/bot/ort/, where the duel worker loads them. Runs before `dev` and `build`; the copies stay out of git.
import { copyFileSync, mkdirSync } from "fs";
import { createRequire } from "module";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const require = createRequire(import.meta.url);
const dist = join(dirname(require.resolve("onnxruntime-web/wasm")), ".");
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "bot", "ort");
mkdirSync(out, { recursive: true });
// (ort.webgpu: for the check of a device, public/bot/speed.html.)
// (The jsep pair runs the net on the graphics chip, for the bot's look-ahead; only fetched where there is one.)
for (const f of ["ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.jsep.wasm", "ort-wasm-simd-threaded.jsep.mjs", "ort.webgpu.min.mjs"]) copyFileSync(join(dist, f), join(out, f));
console.log("ONNX Runtime copied to public/bot/ort");
