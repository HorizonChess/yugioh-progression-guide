// Draws decks as a deck builder lays them out, sorted: node scripts/drivers/draw-decks.mjs <road.json> <out folder>   (from web/; see api/scripts/deck-lab/road.ts)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const [from, to] = process.argv.slice(2);
const host = process.env.NEXT_PUBLIC_IMAGE_HOST ?? /^NEXT_PUBLIC_IMAGE_HOST=(.*)$/m.exec(readFileSync('.env.local', 'utf-8'))?.[1]?.trim().replace(/^["']|["']$/g, '');
const kind = (c) => (c.type.includes('Monster') ? 0 : c.type.includes('Spell') ? 1 : 2);
const sorted = (cards) => [...cards].sort((a, b) => kind(a) - kind(b) || (kind(a) ? 0 : b.level - a.level || b.atk - a.atk) || a.name.localeCompare(b.name));
const grid = (cards, size) => `<div class="g ${size}">${sorted(cards).map((c) => `<img src="${host}/cards/${c.img}.jpg" alt="">`).join('')}</div>`;
const count = (cards) => { const n = [0, 1, 2].map((k) => cards.filter((c) => kind(c) === k).length), high = cards.filter((c) => !kind(c) && c.level > 4).length; return `${n[0]} monsters (${high} need Tributes or more) · ${n[1]} Spells · ${n[2]} Traps`; };
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL });
for (const d of JSON.parse(readFileSync(from, 'utf-8'))) {
    const page = await browser.newPage({ viewport: { width: 1180, height: 900 }, deviceScaleFactor: 2 });
    await page.setContent(`<style>body{margin:0;background:#1a140d;color:#e9d7a8;font:16px Georgia,serif;padding:24px}h1{font-size:26px;margin:0 0 4px;color:#f3cf72}h2{font-size:17px;margin:18px 0 6px;color:#f3cf72}p{margin:0 0 12px;opacity:.8}
.g{display:grid;gap:6px;background:#2a2116;border:1px solid #6b5426;padding:10px}.main{grid-template-columns:repeat(10,1fr)}.small{grid-template-columns:repeat(15,1fr)}img{width:100%;display:block;aspect-ratio:421/614}</style>
<h1>After set ${d.n}: ${d.set}</h1><p>Built from ${d.cards} cards (${d.different} different)</p>
<h2>${d.plan && d.plan !== 'mixed' ? `${d.plan} · ` : ''}Main Deck: ${d.main.length} · ${count(d.main)}</h2>${grid(d.main, 'main')}
${d.extra.length ? `<h2>Extra Deck: ${d.extra.length}</h2>${grid(d.extra, 'small')}` : ''}${d.side.length ? `<h2>Side Deck: ${d.side.length}</h2>${grid(d.side, 'small')}` : ''}
${(d.others ?? []).map((o) => `<h2>Another deck it keeps: ${o.plan} · ${count(o.main)}</h2>${grid(o.main, 'small')}${o.extra.length ? `<h2>Its Extra Deck: ${o.extra.length}</h2>${grid(o.extra, 'small')}` : ''}`).join('')}`);
    const missing = await page.evaluate(async () => { const all = [...document.images]; await Promise.all(all.map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; })))); return all.filter((i) => !i.naturalWidth).length; });
    await page.screenshot({ path: join(to, `rival-deck-set-${String(d.n).padStart(2, '0')}.png`), fullPage: true });
    console.log(d.n, d.set, 'missing pictures:', missing);
    await page.close();
}
await browser.close();
