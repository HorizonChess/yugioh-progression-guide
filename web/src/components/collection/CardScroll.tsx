"use client";

import { useProgression } from "@/context/ProgressionContext";
import { MarkBadge } from "@/components/card/LookLater";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { sameCards, type BinderChapter, type BinderSlot } from "@/components/collection/Binder";
import "@/components/collection/binder.css";
import "@/components/packs/stage/pack-stage.css";

/** Hovering a card tips it toward the pointer, a light catching its face. */
const tilt = (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType !== "mouse") return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    e.currentTarget.style.setProperty("--rx", `${(0.5 - y) * 14}deg`);
    e.currentTarget.style.setProperty("--ry", `${(x - 0.5) * 16}deg`);
    e.currentTarget.style.setProperty("--gx", `${x * 100}%`);
    e.currentTarget.style.setProperty("--gy", `${y * 100}%`);
};
const untilt = (e: React.PointerEvent<HTMLElement>) => {
    for (const k of ["--rx", "--ry", "--gx", "--gy"]) e.currentTarget.style.removeProperty(k);
};

/** "Super Rare" → "SR", for captions too narrow for the full name (phones). */
const shortRarity = (r: string) => (r === "Secret Rare" ? "ScR" : r.split(/\s+/).map((w) => w[0]).join("").toUpperCase());

/** The grid's top padding (the CSS's), and how many rows beyond the view stay drawn each side. */
const PAD = 6;
const OVERSCAN = 3;
/** A row's height until the first one is measured. */
const GUESS_ROW = 250;
/** The gap between rows (the CSS's). */
const ROW_GAP = 26;

/**
 * The collection as one long scrolling wall of cards laid on velvet (the default
 * view; the binder is the other): spare copies fan out behind a card, rares glow
 * in their rarity's colour. Only owned cards are passed in: the whole collection, set after set
 * with no break between them. Only the rows in view (and a few either side) are drawn; the rest are
 * empty space of the same height, so a collection of thousands scrolls as lightly as a handful.
 * The chapter chips stay pinned at the top: the one you're scrolling through lights up, and a tap
 * on one jumps to it.
 */
export default function CardScroll({ slots, chapters, activeChapter, onChapter, onSpot, onOpen, bind, empty, showKey = null, startAt = null }: {
    slots: BinderSlot[];
    chapters: BinderChapter[];
    activeChapter: string | null;
    onChapter: (key: string) => void;
    /** Scrolled on to another chapter's cards. */
    onSpot?: (key: string) => void;
    onOpen: (s: BinderSlot) => void;
    bind: (s: BinderSlot) => { onPointerLeave?: (e: React.PointerEvent<HTMLElement>) => void };
    empty?: string;
    /** Keep this card in view (the close-up stepping through cards). */
    showKey?: string | null;
    /** Open on this chapter's cards (one picked in the binder), not at the top. */
    startAt?: string | null;
}) {
    const { marks } = useProgression();
    const scroller = useRef<HTMLDivElement>(null);
    const gridRef = useRef<HTMLDivElement>(null);
    // A card with no picture takes no place on the wall.
    const items = useMemo(() => slots.filter((s) => s.card.card_images[0]?.image_url_small), [slots]);
    const wall = items.some((s) => s.chapter);

    // The grid's shape, measured: how many cards a row holds and how tall a row is (gap included).
    const [cols, setCols] = useState(4);
    const [pitch, setPitch] = useState(GUESS_ROW);
    // A far jump aimed by the estimate, corrected once its card is drawn.
    const aim = useRef<{ key: string; tries: number } | null>(null);
    const measured = useRef(false);
    // The chapter a tapped chip is taking you to (and its first card, if you own one). It stays the lit
    // one until you scroll by hand: the cards passed on the way, or sharing its first row, have no say.
    const heading = useRef<{ key: string; card: string | null; there: boolean } | null>(startAt ? { key: startAt, card: null, there: true } : null);
    // Which rows are drawn.
    const [rows, setRows] = useState({ from: 0, to: 8 });
    const totalRows = Math.ceil(items.length / cols);

    /** Where the grid's first row starts, in the scroller's own scrolled space. */
    const gridTop = () => {
        const box = scroller.current, grid = gridRef.current;
        return box && grid ? grid.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop + PAD : 0;
    };
    const chipsHeight = () => scroller.current?.querySelector(".cscroll__chips")?.getBoundingClientRect().height ?? 0;

    // Measure the grid and work out which rows the view covers; again on every scroll and resize.
    useLayoutEffect(() => {
        const box = scroller.current, grid = gridRef.current;
        if (!box || !grid) return;
        let raf = 0;
        const update = () => {
            raf = 0;
            const tracks = getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length || 1;
            // A row's height, gap included, from the grid's own exact sizes (whole pixels would be a little out, and add up to a jump over many rows).
            const style = getComputedStyle(grid), sizes = style.gridTemplateRows.split(" ").map(parseFloat).filter((h) => h > 0);
            const full = sizes.length > 1 ? sizes.slice(0, -1) : sizes;
            const measure = full.length ? full.reduce((a, b) => a + b, 0) / full.length + (parseFloat(style.rowGap) || 0) : 0;
            if (tracks !== cols) setCols(tracks);
            // (Only a real change: the rounding differs a little with the rows drawn, and mustn't set it swinging.)
            if (measure > 20 && (!measured.current || Math.abs(measure - pitch) > 0.4)) {
                measured.current = true;
                setPitch(measure);
            }
            const top = box.scrollTop - gridTop();
            const first = Math.max(0, Math.floor(top / pitch) - OVERSCAN);
            const last = Math.ceil((top + box.clientHeight) / pitch) + OVERSCAN;
            setRows((r) => (r.from === first && r.to === last ? r : { from: first, to: last }));
            // The jump's card is drawn: put it exactly under the chips.
            const want = aim.current;
            const card = want && box.querySelector<HTMLElement>(`[data-key="${CSS.escape(want.key)}"]`);
            if (want && card) {
                // (By its place in the layout: a card just drawn is still rising into it.)
                const top = grid.getBoundingClientRect().top + card.offsetTop - grid.offsetTop;
                const off = top - box.getBoundingClientRect().top - chipsHeight() - 4;
                if (Math.abs(off) > 2 && want.tries++ < 4) box.scrollBy({ top: off, behavior: "instant" });
                else aim.current = null;
            } else if (want) {
                // Not drawn yet: head for where it should be, by the rows as they are measured now.
                const i = items.findIndex((s) => s.key === want.key);
                const by = i < 0 ? 0 : gridTop() + Math.floor(i / tracks) * (measure > 20 ? measure : pitch) - chipsHeight() - 4 - box.scrollTop;
                if (Math.abs(by) > 2 && want.tries++ < 4) box.scrollBy({ top: by, behavior: "instant" });
            }
        };
        const queue = () => (raf ||= requestAnimationFrame(update));
        // A glide that has come to rest: settle exactly on its card (rows measured on the way may have shifted it).
        let rest: ReturnType<typeof setTimeout> | undefined;
        const settle = () => {
            clearTimeout(rest);
            const to = heading.current;
            if (!to?.card || to.there) return;
            rest = setTimeout(() => {
                to.there = true;
                if (heading.current !== to) return;
                aim.current = { key: to.card!, tries: 0 };
                queue();
            }, 140);
        };
        const onScroll = () => {
            queue();
            settle();
        };
        box.addEventListener("scroll", onScroll, { passive: true });
        settle();
        const ro = new ResizeObserver(queue);
        ro.observe(box);
        update();
        return () => {
            box.removeEventListener("scroll", onScroll);
            clearTimeout(rest);
            ro.disconnect();
            cancelAnimationFrame(raf);
        };
    }, [cols, pitch, items, rows]);

    // Scrolling by hand takes over from a tapped chip.
    useEffect(() => {
        const box = scroller.current;
        if (!box) return;
        const letGo = (e: Event) => {
            // (A touch on the chips, or a press of one, is not a scroll of the wall.)
            if (e.type !== "wheel" && (e.target as Element).closest(".cscroll__chips")) return;
            heading.current = null;
            aim.current = null;
        };
        const how = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
        for (const t of how) box.addEventListener(t, letGo, { passive: true });
        return () => {
            for (const t of how) box.removeEventListener(t, letGo);
        };
    }, []);

    // A chip tapped on the wall: scroll to that chapter's first card.
    const pick = (key: string, leap = false) => {
        if (!wall) {
            // Among search results: the search clears, and the wall that comes back opens on this chapter.
            heading.current = { key, card: null, there: true };
            return onChapter(key);
        }
        const at = items.findIndex((s) => s.chapter === key);
        const box = scroller.current;
        if (at < 0 || !box) {
            heading.current = { key, card: null, there: true };
            return onChapter(key);
        }
        const first = items[at]!;
        const by = gridTop() + Math.floor(at / cols) * pitch - chipsHeight() - 4 - box.scrollTop;
        // A glide when it's near; a leap across a long way (a glide through thousands of cards drags).
        const near = !leap && Math.abs(by) < box.clientHeight * 3;
        heading.current = { key, card: first.key, there: !near };
        aim.current = near ? null : { key: first.key, tries: 0 };
        box.scrollTo({ top: box.scrollTop + by, behavior: near ? "smooth" : "instant" });
        onSpot?.(key);
    };

    // Which chapter's cards are at the top of the view, under the chips. (The handler is read as it is
    // now: watching afresh each time the page draws would report where you are in the middle of a glide.)
    const spot = useRef(onSpot);
    /** The chapter last tapped, for as long as its cards are in the top row. */
    const landed = useRef<string | null>(null);
    useEffect(() => {
        spot.current = onSpot;
    });
    useEffect(() => {
        const box = scroller.current;
        if (!box || !wall) return;
        let raf = 0, last = "";
        const spy = () => {
            raf = 0;
            if (heading.current) {
                last = "";
                landed.current = heading.current.key;
                return;
            }
            // The row at the top, once most of it shows: a chip's tap stops right on a row's edge, and a
            // nudge either way mustn't change the pack.
            const at = Math.max(0, Math.floor((box.scrollTop + chipsHeight() - gridTop()) / pitch + 0.4));
            const row = items.slice(Math.min(at, Math.ceil(items.length / cols) - 1) * cols).slice(0, cols);
            // A row two packs share is the later one's (its chip brings you here), unless you came for the earlier.
            if (!row.some((s) => s.chapter === landed.current)) landed.current = null;
            const k = landed.current ?? row.at(-1)?.chapter;
            if (k && k !== last) spot.current?.((last = k));
        };
        const onScroll = () => (raf ||= requestAnimationFrame(spy));
        box.addEventListener("scroll", onScroll, { passive: true });
        spy();
        return () => {
            box.removeEventListener("scroll", onScroll);
            cancelAnimationFrame(raf);
        };
    }, [wall, items, cols, pitch]);

    // Keep the lit chip in sight in the chip row. (Only the row moves: `scrollIntoView` would also stop the wall's glide.)
    useEffect(() => {
        const row = scroller.current?.querySelector<HTMLElement>(".cscroll__chips");
        const chip = activeChapter && row?.querySelector<HTMLElement>(`[data-chip="${CSS.escape(activeChapter)}"]`);
        if (!row || !chip) return;
        const r = row.getBoundingClientRect(), c = chip.getBoundingClientRect(), edge = 12;
        if (c.left < r.left + edge) row.scrollBy({ left: c.left - r.left - edge });
        else if (c.right > r.right - edge) row.scrollBy({ left: c.right - r.right + edge });
    }, [activeChapter]);

    // A new list (a search, or the collection changing) starts at the top, or on the chapter picked as it
    // was called up; the same cards fetched again stay where they are.
    const listed = useRef<BinderSlot[] | null>(null);
    useEffect(() => {
        const to = heading.current;
        if (wall && listed.current !== slots && to && !to.card && items.some((s) => s.chapter === to.key)) {
            listed.current = slots;
            return pick(to.key, true);
        }
        if (!listed.current) {
            listed.current = slots;
            heading.current = null;
            return;
        }
        const same = sameCards(listed.current, slots);
        listed.current = slots;
        if (same) return;
        heading.current = null;
        aim.current = null;
        scroller.current?.scrollTo({ top: 0 });
        // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new list; `items`, `wall` and `pick` follow it
    }, [slots]);

    // The close-up stepped to a card: keep it in view, drawn or not.
    useEffect(() => {
        const box = scroller.current;
        const at = showKey ? items.findIndex((s) => s.key === showKey) : -1;
        if (!box || at < 0) return;
        heading.current = null;
        const top = gridTop() + Math.floor(at / cols) * pitch, foot = top + pitch - ROW_GAP;
        const chips = chipsHeight();
        if (top < box.scrollTop + chips) box.scrollTo({ top: top - chips - 4 });
        else if (foot > box.scrollTop + box.clientHeight) box.scrollTo({ top: foot - box.clientHeight + 4 });
        // Only when the close-up moves: scrolling about meanwhile mustn't pull it back.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showKey]);

    const from = Math.min(rows.from, Math.max(0, totalRows - 1)) * cols;
    const to = Math.min(items.length, rows.to * cols);
    const above = Math.floor(from / cols), below = Math.max(0, totalRows - Math.ceil(to / cols));

    return (
        <div className="cscroll" ref={scroller}>
            <div className="cscroll__chips" role="tablist" aria-label="Chapters">
                {chapters.map((c) => (
                    <button key={c.key} role="tab" aria-selected={c.key === activeChapter} className={`cscroll__chip ${c.key === activeChapter ? "cscroll__chip--on" : ""}`} data-chip={c.key} onClick={() => pick(c.key)} title={c.label}>
                        <b>{c.key}</b><small>{c.total === null ? c.owned : `${c.owned}/${c.total}`}</small>
                    </button>
                ))}
            </div>
            {!slots.length && empty && <p className="cscroll__empty">{empty}</p>}
            {/* The rows out of view are space, not cards: the padding stands in for them. */}
            <div className="cscroll__grid" ref={gridRef} style={{ paddingTop: PAD + above * pitch, paddingBottom: below * pitch }}>
                {items.slice(from, to).map((s, n) => {
                    const art = s.card.card_images[0]!.image_url_small;
                    // (The peek listens for the pointer leaving too: both are told, or the card stays tipped.)
                    const peek = bind(s);
                    return (
                        <figure key={s.key} data-key={s.key} data-chapter={s.chapter} className="cvault" data-tier={s.tier} style={{ "--i": n % cols } as React.CSSProperties}>
                            <button type="button" className="cvault__card" data-card-id={s.card.id} onClick={() => onOpen(s)} aria-label={s.count > 1 ? `${s.card.name}, ${s.count} copies` : s.card.name}
                                {...peek} onPointerMove={tilt} onPointerLeave={(e) => { untilt(e); peek.onPointerLeave?.(e); }}>
                                {/* the spare copies: the edges of up to two more cards under it, the deepest drawn first */}
                                {[2, 1].filter((k) => k < Math.min(s.count, 3)).map((k) => (
                                    <span key={k} className="cvault__stack" style={{ "--k": k } as React.CSSProperties} aria-hidden="true" />
                                ))}
                                <img src={art} alt="" loading="lazy" decoding="async" />
                                {s.tier !== "Common" && <span className="cvault__foil" aria-hidden="true" />}
                                <span className="cvault__glare" aria-hidden="true" />
                                {s.count > 1 && <span className="cvault__count">×{s.count}</span>}
                                {marks.has(s.card.id) && <MarkBadge />}
                            </button>
                            <figcaption>{s.code && <b>{s.code}</b>}<i /><span className="cvault__rarity">{s.rarity}</span><span className="cvault__rarity--short">{shortRarity(s.rarity)}</span></figcaption>
                        </figure>
                    );
                })}
            </div>
        </div>
    );
}
