// Measures a page's spacing in the browser, for spacing-audit.mjs: what a stylesheet mistake looks like
// in numbers. Everything is measured as drawn (after transforms), and only what can be seen counts.

/** Runs in the page. Returns [{ kind, what, detail }], one line per mistake found. */
export function measureSpacing({ minGap = 4 } = {}) {
    const out = [];
    const W = innerWidth, H = innerHeight;
    const name = (el) => {
        const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
        const text = (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 28);
        return `${el.tagName.toLowerCase()}${cls ? "." + cls : ""} "${text}"`;
    };
    const add = (kind, el, detail) => out.push({ kind, what: name(el), detail });
    const px = (v) => parseFloat(v) || 0;
    const scrolls = (s) => /(auto|scroll)/.test(s);
    const all = [...document.body.querySelectorAll("*")].filter((el) => !el.closest("svg, [aria-hidden='true'], nextjs-portal, script, style, .sr-only"));
    const shown = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    /** The part of a box its clipping ancestors leave on show. */
    const clip = (el, r) => {
        let [l, t, rt, b] = [r.left, r.top, r.right, r.bottom];
        for (let p = el; p && p !== document.body; p = p.parentElement) {
            const s = getComputedStyle(p);
            if (s.overflowX === "visible" && s.overflowY === "visible") continue;
            const c = p.getBoundingClientRect();
            l = Math.max(l, c.left); rt = Math.min(rt, c.right); t = Math.max(t, c.top); b = Math.min(b, c.bottom);
        }
        return { left: l, top: t, right: rt, bottom: b, width: rt - l, height: b - t };
    };
    /** On top at its middle: not under a dialog or another layer. */
    const onTop = (el, r) => {
        const x = (Math.max(r.left, 0) + Math.min(r.right, W)) / 2, y = (Math.max(r.top, 0) + Math.min(r.bottom, H)) / 2;
        const hit = document.elementsFromPoint(x, y).filter((e) => e.tagName !== "NEXTJS-PORTAL")[0];
        return !hit || hit === el || el.contains(hit) || hit.contains(el) || getComputedStyle(el).pointerEvents === "none";
    };

    // The lines of text on show, each as tall as its letters (not its line box).
    const texts = [];
    for (const el of all) {
        if (!shown(el)) continue;
        const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.data.trim());
        if (!own.length) continue;
        const s = getComputedStyle(el), size = px(s.fontSize);
        if (size < 2 || s.color === "rgba(0, 0, 0, 0)" && !s.backgroundClip.includes("text")) continue;
        const lines = [];
        for (const n of own) {
            const range = document.createRange();
            range.selectNodeContents(n);
            for (const r of range.getClientRects()) if (r.width > 1) lines.push(r);
        }
        if (!lines.length) continue;
        const letters = lines.map((r) => { const mid = (r.top + r.bottom) / 2, h = size * 0.74; return { left: r.left, right: r.right, top: mid - h / 2, bottom: mid + h / 2 }; });
        const box = { left: Math.min(...letters.map((l) => l.left)), right: Math.max(...letters.map((l) => l.right)), top: Math.min(...letters.map((l) => l.top)), bottom: Math.max(...letters.map((l) => l.bottom)) };
        const seen = clip(el, box);
        if (seen.width < 2 || seen.height < 2 || seen.right < 0 || seen.left > W || seen.bottom < 0 || seen.top > H || !onTop(el, seen)) continue;
        const rows = [...new Set(lines.map((r) => Math.round(r.top / 3)))].length;
        texts.push({ el, box, seen, size, rows, s });

        // Lines of one text too close together (an underline needs more room).
        const lh = s.lineHeight === "normal" ? 1.2 : px(s.lineHeight) / size;
        const under = s.textDecorationLine.includes("underline");
        if (rows > 1 && lh < (under ? 1.35 : 1.12)) add("tight-lines", el, `${rows} lines at ${lh.toFixed(2)}${under ? ", underlined" : ""}`);

        // Cut off, or past the screen's edge.
        const scroller = (() => { for (let p = el; p && p !== document.body; p = p.parentElement) if (scrolls(getComputedStyle(p).overflowX)) return p; })();
        if (!scroller && (box.right > W + 1 || box.left < -1)) add("off-screen", el, `${Math.round(box.left)}..${Math.round(box.right)} of ${W}`);
        else if (!scroller && s.textOverflow !== "ellipsis" && (seen.left - box.left > 1.5 || box.right - seen.right > 1.5)) add("cut-off", el, `${Math.round(box.right - box.left)}px shown ${Math.round(seen.width)}`);
        for (let p = el; p && p !== document.body; p = p.parentElement) {
            const ps = getComputedStyle(p);
            if (scrolls(ps.overflowY)) break;
            if (ps.overflowY === "visible") continue;
            const c = p.getBoundingClientRect();
            if (c.bottom < box.bottom - 1 || c.top > box.top + 1) { if (ps.webkitLineClamp === "none") add("cut-off", el, `top/bottom by ${p === el ? "itself" : name(p)}`); break; }
        }
        if (s.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) add("ellipsis", el, `${el.scrollWidth} in ${el.clientWidth}`);

        // Out of its own box, or nearer its edge than a hand's breadth (boxes that are drawn: a fill or an edge).
        let p = el;
        while (p && p !== document.body && !drawn(p)) p = p.parentElement;
        if (p && p !== document.body) {
            const c = p.getBoundingClientRect();
            const d = { left: seen.left - c.left, right: c.right - seen.right, top: box.top - c.top, bottom: c.bottom - box.bottom };
            const turned = getComputedStyle(p).transform !== "none";
            if (!turned) for (const [side, v] of Object.entries(d)) if (v < 2 && !(scrolls(getComputedStyle(p).overflowY))) add("at-edge", el, `${side} ${v.toFixed(1)}px of ${name(p)}`);
            // A button's or pill's words off its middle.
            if (p.matches("button, a, [role=button], [role=radio], [role=tab]") && p.children.length === 0 && !turned) {
                if (Math.abs(d.top - d.bottom) > 4) add("uneven", p, `top ${d.top.toFixed(1)} bottom ${d.bottom.toFixed(1)}`);
                if (s.textAlign === "center" && Math.abs(d.left - d.right) > 5) add("uneven", p, `left ${d.left.toFixed(1)} right ${d.right.toFixed(1)}`);
            }
        }
    }
    function drawn(el) {
        const s = getComputedStyle(el);
        if (s.backgroundClip.includes("text")) return false;
        return s.backgroundColor !== "rgba(0, 0, 0, 0)" || (s.backgroundImage !== "none" && !s.backgroundImage.includes("url(") ) || px(s.borderTopWidth) + px(s.borderBottomWidth) > 1.5 || (s.boxShadow !== "none" && /0px 0px 0px [1-9]/.test(s.boxShadow));
    }

    // Texts over each other, or nearly.
    const related = (a, b) => a.contains(b) || b.contains(a);
    for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
        const a = texts[i], b = texts[j];
        if (related(a.el, b.el)) continue;
        const x = Math.min(a.seen.right, b.seen.right) - Math.max(a.seen.left, b.seen.left);
        const y = Math.min(a.seen.bottom, b.seen.bottom) - Math.max(a.seen.top, b.seen.top);
        if (x > 1 && y > 1) add("text-over-text", a.el, `${name(b.el)} by ${Math.round(x)}x${Math.round(y)}`);
        else if (x > 1 && y > -minGap) add("text-near-text", a.el, `${name(b.el)} ${(-y).toFixed(1)}px below/above`);
        else if (y > 1 && x > -minGap && a.el.parentElement !== b.el.parentElement) add("text-near-text", a.el, `${name(b.el)} ${(-x).toFixed(1)}px beside`);
    }
    // Texts against controls and fields, and controls against each other.
    const controls = [...document.querySelectorAll("input:not([type=checkbox]):not([type=radio]), select, textarea, button, a[href], [role=combobox]")]
        .filter((el) => shown(el) && !el.closest("nextjs-portal") && (el.matches("input, select, textarea, [role=combobox]") || drawn(el)))
        .map((el) => ({ el, r: clip(el, el.getBoundingClientRect()) })).filter(({ el, r }) => r.width > 4 && r.height > 4 && r.bottom > 0 && r.top < H && onTop(el, r));
    for (const t of texts) for (const c of controls) {
        if (related(t.el, c.el) || (getComputedStyle(t.el).position === "absolute")) continue;
        const x = Math.min(t.seen.right, c.r.right) - Math.max(t.seen.left, c.r.left), y = Math.min(t.seen.bottom, c.r.bottom) - Math.max(t.seen.top, c.r.top);
        if (x > 1 && y > 1) add("text-over-control", t.el, `${name(c.el)} by ${Math.round(x)}x${Math.round(y)}`);
        else if (x > 1 && y > -minGap) add("text-near-control", t.el, `${name(c.el)} ${(-y).toFixed(1)}px`);
        else if (y > 1 && x > -minGap) add("text-near-control", t.el, `${name(c.el)} ${(-x).toFixed(1)}px beside`);
    }
    for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) {
        const a = controls[i], b = controls[j];
        if (related(a.el, b.el)) continue;
        const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (x > 1 && y > -minGap && y <= 1) add("controls-near", a.el, `${name(b.el)} ${(-y).toFixed(1)}px below/above`);
        else if (y > 1 && x > -minGap && x <= 1) add("controls-near", a.el, `${name(b.el)} ${(-x).toFixed(1)}px beside`);
    }
    if (document.documentElement.scrollWidth > W + 1) out.push({ kind: "page-wide", what: "page", detail: `${document.documentElement.scrollWidth} in ${W}` });
    for (const el of all) {
        if (!shown(el)) continue;
        const s = getComputedStyle(el);
        if (scrolls(s.overflowX) && el.scrollWidth > el.clientWidth + 1 && s.overflowX !== "hidden" && el.clientWidth > 40) add("scrolls-sideways", el, `${el.scrollWidth} in ${el.clientWidth}`);
    }
    const once = new Set();
    return out.filter((o) => { const k = JSON.stringify(o); return !once.has(k) && once.add(k); });
}

/**
 * Points at, then focuses by keyboard, one of each kind of control on show, and says what moved round
 * it, and whether its ring or glow is cut off or runs over a neighbour's words.
 * Returns the same kind of lines as measureSpacing.
 */
export async function measureStates(page, { root = "body", max = 60 } = {}) {
    const out = [];
    const count = await page.evaluate(({ root, max }) => {
        const seen = new Set();
        let n = 0;
        document.querySelectorAll("[data-sa]").forEach((e) => e.removeAttribute("data-sa"));
        const scope = [...document.querySelectorAll(root)].at(-1) ?? document.body;
        for (const el of scope.querySelectorAll("button, a[href], input, select, textarea, [role=combobox], [tabindex='0']")) {
            if (el.disabled || el.closest("nextjs-portal") || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 3 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
            const key = `${el.tagName}|${el.className}|${el.parentElement?.className}|${el.getAttribute("aria-pressed")}${el.getAttribute("aria-checked")}${el.getAttribute("aria-current")}`;
            if (seen.has(key) || n >= max) continue;
            seen.add(key);
            el.setAttribute("data-sa", n++);
        }
        window.__sa = {
            // Laid-out boxes (transforms don't count: a lift moves nothing else).
            boxes: () => [...document.body.querySelectorAll("*")].filter((e) => e instanceof HTMLElement && !e.closest("nextjs-portal")).map((e) => [e, e.offsetLeft, e.offsetTop, e.offsetWidth, e.offsetHeight]),
            name: (el) => `${el.tagName.toLowerCase()}.${String(el.className).trim().split(/\s+/).slice(0, 2).join(".")} "${(el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 28)}"`,
            look: (el) => { const s = getComputedStyle(el), i = el.nextElementSibling ? getComputedStyle(el.nextElementSibling) : null; return [s.outlineStyle + s.outlineWidth, s.boxShadow, s.backgroundColor, s.backgroundImage, s.color, s.borderColor, s.filter, s.transform, s.textDecorationColor, s.opacity, i?.outlineStyle, i?.boxShadow, [...el.querySelectorAll("*")].slice(0, 12).map((c) => { const k = getComputedStyle(c); return k.boxShadow + k.transform + k.color + k.filter + k.outlineStyle; }).join()].join("|"); },
            /** How far past its box its ring or outer glow is drawn. */
            reach: (el) => {
                const s = getComputedStyle(el);
                let d = s.outlineStyle !== "none" ? (parseFloat(s.outlineWidth) || 0) + (parseFloat(s.outlineOffset) || 0) : 0;
                for (const part of s.boxShadow.split(/,(?![^(]*\))/)) {
                    if (part.includes("inset") || part === "none" || /rgba\(0, 0, 0/.test(part)) continue;
                    const n = [...part.replace(/rgba?\([^)]*\)|color\([^)]*\)/g, "").matchAll(/-?[\d.]+px/g)].map((m) => parseFloat(m[0]));
                    d = Math.max(d, (n[2] ?? 0) * 0.5 + (n[3] ?? 0));
                }
                return d;
            },
            check: (el) => {
                const found = [], d = window.__sa.reach(el), r = el.getBoundingClientRect();
                if (d < 1) return found;
                const ring = { left: r.left - d, top: r.top - d, right: r.right + d, bottom: r.bottom + d };
                for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
                    const s = getComputedStyle(p);
                    if (s.overflowX === "visible" && s.overflowY === "visible") continue;
                    const c = p.getBoundingClientRect();
                    const cut = Object.entries({ left: c.left - ring.left, top: c.top - ring.top, right: ring.right - c.right, bottom: ring.bottom - c.bottom }).filter(([side, v]) => v > 0.9 && v <= d + 0.5 && !(side === "left" && c.left <= 0) && !(side === "right" && c.right >= innerWidth));
                    if (cut.length) found.push(`ring of ${d}px cut ${cut.map(([k, v]) => `${k} ${v.toFixed(1)}`).join(", ")} by ${window.__sa.name(p).split(' "')[0]}`);
                }
                const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
                while (walk.nextNode()) {
                    const n = walk.currentNode, e = n.parentElement;
                    if (!n.data.trim() || el.contains(e) || e.contains(el) || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || e.closest("[aria-hidden=true], nextjs-portal, script, style")) continue;
                    const g = document.createRange(); g.selectNodeContents(n);
                    for (const t of g.getClientRects()) {
                        const size = parseFloat(getComputedStyle(e).fontSize), mid = (t.top + t.bottom) / 2;
                        if (t.left < ring.right && t.right > ring.left && mid - size * 0.37 < ring.bottom && mid + size * 0.37 > ring.top && !(mid > r.top && mid < r.bottom && t.left < r.right && t.right > r.left)) { found.push(`ring of ${d}px over "${n.data.trim().slice(0, 24)}"`); break; }
                    }
                }
                return found;
            },
        };
        return n;
    }, { root, max });
    const settle = () => page.waitForTimeout(260);
    for (let i = 0; i < count; i++) {
        const loc = page.locator(`[data-sa="${i}"]`);
        for (const state of ["hover", "focus"]) {
            await page.mouse.move(1, 1);
            await page.evaluate(() => document.activeElement?.blur?.());
            await settle();
            const ok = await page.evaluate((i) => { const el = document.querySelector(`[data-sa="${i}"]`); if (!el) return false; window.__sa.before = window.__sa.boxes(); window.__sa.was = window.__sa.look(el); return true; }, i);
            if (!ok) break;
            if (state === "hover") { if (!(await loc.hover({ timeout: 600, noWaitAfter: true }).then(() => true, () => false))) continue; }
            else { await page.keyboard.press("Shift"); await loc.evaluate((el) => el.focus({ preventScroll: true, focusVisible: true })); }
            await settle();
            const found = await page.evaluate(({ i, state }) => {
                const el = document.querySelector(`[data-sa="${i}"]`);
                if (!el) return [];
                const lines = [];
                const moved = window.__sa.before.filter(([e, l, t, w, h]) => e.isConnected && (Math.abs(e.offsetLeft - l) > 0.5 || Math.abs(e.offsetTop - t) > 0.5 || Math.abs(e.offsetWidth - w) > 0.5 || Math.abs(e.offsetHeight - h) > 0.5)).map(([e]) => e);
                if (moved.length) lines.push([`${state}-moves`, moved.slice(0, 3).map(window.__sa.name).join(" + ") + (moved.length > 3 ? ` (${moved.length})` : "")]);
                if (state === "focus" && document.activeElement === el && window.__sa.look(el) === window.__sa.was) lines.push(["focus-unseen", ""]);
                for (const f of window.__sa.check(el)) lines.push([`${state}-ring`, f]);
                return lines.map(([kind, detail]) => ({ kind, what: window.__sa.name(el), detail }));
            }, { i, state });
            out.push(...found);
        }
    }
    await page.mouse.move(1, 1);
    await page.evaluate(() => document.activeElement?.blur?.());
    return out;
}
