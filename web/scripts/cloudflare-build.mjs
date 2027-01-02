// Builds the site for Cloudflare into web/out: the same static export, plus what the server does for its
// files on Render (api/src/app.ts, static-site.ts): headers, caching, and the names Next asks for.
//
//   npm run build:cloudflare -w web
import { execSync } from "node:child_process";
import { copyFileSync, cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { securityHeaders } from "./cloudflare-headers.mjs";

const WEB = join(dirname(fileURLToPath(import.meta.url)), ".."), OUT = join(WEB, "out");
// Card pictures and the duel engine's data come through the site itself (cloudflare/worker.js, /store), not from R2's
// test address, which is slowed down under traffic. Pages opened before this still load from there, so it stays allowed.
const IMAGES = "/store", OLD_IMAGES = "https://pub-9397530dccf24d04a56c8eafb6e3edd0.r2.dev";
const MAX_FILES = 20_000, MAX_BYTES = 25 * 1024 * 1024; // the free plan's

// The card data, as files of the site: free and unlimited, where the server's traffic is neither. (From the database in
// api/.env: after a sync-cards, build and deploy the site again.) Under its version's name, so browsers keep it for good.
const cards = mkdtempSync(join(tmpdir(), "ygo-cards-"));
const said = execSync(`npm run --silent export-cards -w @ygo/api -- "${cards}"`, { cwd: join(WEB, ".."), encoding: "utf8" }).trim();
const version = said.split(/\s+/).at(-1);
if (!/^[0-9a-f]{12}$/.test(version)) throw new Error(`The card data wasn't written: ${said}`);
console.log(`Card data ${version}: ${said.split("\n")[0]}`);

// Which build this is, for bug reports.
const build = execSync("git rev-parse --short HEAD", { cwd: WEB, encoding: "utf8" }).trim();
// (Set here so .env.local's, which point at the local server, don't get built in.)
execSync("npm run build", { cwd: WEB, stdio: "inherit", env: { ...process.env, NEXT_PUBLIC_VERSION: build, NEXT_PUBLIC_API_URL: "", NEXT_PUBLIC_BASE_PATH: "", NEXT_PUBLIC_IMAGE_HOST: IMAGES, NEXT_PUBLIC_CARD_FILES: `/card-data/${version}` } });
cpSync(cards, join(OUT, "card-data", version), { recursive: true });
rmSync(cards, { recursive: true });

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const url = (file) => relative(OUT, file).split(sep).join("/");

// Next writes a page's prefetch payload to menu/__next.menu/__PAGE__.txt and asks for menu/__next.menu.__PAGE__.txt.
let named = 0;
for (const file of walk(OUT)) {
    const m = /^(.*?)(__next\.[^/]+)\/(.+)\.txt$/.exec(url(file));
    if (m) { copyFileSync(file, join(OUT, m[1], `${m[2]}.${m[3].replaceAll("/", ".")}.txt`)); named++; }
}

const lines = (headers) => Object.entries(headers).map(([k, v]) => `  ${k}: ${v}`);
// By kind of file: public/packs shares its name with the page /packs/, which must not be kept for a week.
const kinds = [...new Set(walk(join(WEB, "public")).map((f) => relative(join(WEB, "public"), f).split(sep)).filter((p) => p.length > 1 && /\.\w+$/.test(p.at(-1))).map((p) => `/${p[0]}/*.${p.at(-1).split(".").pop()}`))].filter((k) => !/\.(html|txt)$/.test(k));
// (Pages keep Cloudflare's own rule, to always check for a new version.)
writeFileSync(join(OUT, "_headers"), [
    "/*", ...lines(securityHeaders(OLD_IMAGES)),
    ...["/_next/static/*", "/card-data/*"].flatMap((k) => [k, "  cache-control: public, max-age=31536000, immutable"]),
    ...kinds.flatMap((k) => [k, "  cache-control: public, max-age=604800"]), "",
].join("\n"));

// The Worker, and what goes through it (cloudflare/pages/wrangler.jsonc).
copyFileSync(join(WEB, "cloudflare", "worker.js"), join(OUT, "_worker.js"));
writeFileSync(join(OUT, "_routes.json"), JSON.stringify({ version: 1, include: ["/api/*", "/store/*"], exclude: [] }));

const files = walk(OUT), bad = [];
if (files.length > MAX_FILES) bad.push(`${files.length} files: the free plan takes ${MAX_FILES}`);
for (const f of files) {
    if (statSync(f).size > MAX_BYTES) bad.push(`${url(f)} is over 25 MB`);
    if (/_next\/static\/.*\.js$/.test(url(f)) && readFileSync(f, "utf8").includes("localhost:4000")) bad.push(`${url(f)} calls the local server`);
}
if (bad.length) { console.error(bad.join("\n")); process.exit(1); }
console.log(`Ready for Cloudflare: ${files.length} files, ${named} prefetch names, the largest ${(Math.max(...files.map((f) => statSync(f).size)) / 1048576).toFixed(1)} MB.`);
