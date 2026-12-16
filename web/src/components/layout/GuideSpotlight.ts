"use client";

import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * What a line of Yugi's points at: the first element on screen matching `target` (a CSS
 * selector, alternatives comma-separated), followed as it moves, and where he should stand
 * so he doesn't cover it.
 *  - Wider screens: always his left-hand corner. When his tablet would cover the target,
 *    it rises above it, like a speech bubble, while he stays standing in his corner.
 *  - Phones: always along the bottom. When his strip would cover the target, it rises
 *    just above it.
 *    Nothing on the page moves for him either way.
 *
 * The ring is drawn next to Yugi (in his own container) rather than on the target, so a
 * container that clips its contents can't cut it off, and inside a scaled page (the deck
 * builder) it's placed in that page's own coordinates.
 */
export type Spot = { left: number; top: number; width: number; height: number };

const PAD = 6;

/** Where a fixed child of `el` is placed against (on screen), and its scale: the viewport, or a scaled page. */
function containingBlock(el: Element | null): { x: number; y: number; w: number; h: number; scale: number } {
    for (let at = el?.parentElement; at && at !== document.body; at = at.parentElement) {
        const s = getComputedStyle(at);
        if (s.transform !== "none" || s.filter !== "none" || s.perspective !== "none" || /transform|filter/.test(s.willChange)) {
            const r = at.getBoundingClientRect();
            return { x: r.left, y: r.top, w: r.width, h: r.height, scale: at.offsetWidth ? r.width / at.offsetWidth : 1 };
        }
    }
    return { x: 0, y: 0, w: innerWidth, h: innerHeight, scale: 1 };
}

export function findTarget(target: string | undefined): Element | null {
    if (!target) return null;
    for (const sel of target.split(",")) {
        try {
            // The first one laid out: a list can hold the same card twice, one copy on a hidden page.
            for (const el of document.querySelectorAll(sel.trim())) if (el.getBoundingClientRect().width > 0) return el;
        } catch {
            /* a selector this browser can't read: try the next */
        }
    }
    return null;
}

/** What rings a card wherever a list shows it (tiles carry `data-card-id`). */
export const cardTarget = (id: number) => `[data-card-id="${id}"]`;

/** Whether `el` can be seen where it is: on screen, and not scrolled out of its list or under something else. */
function inSight(el: Element, b: DOMRect): boolean {
    const x = b.left + b.width / 2, y = b.top + b.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
    const hit = document.elementFromPoint(x, y);
    return !!hit && el.contains(hit);
}

type Box = { left: number; top: number; right: number; bottom: number };
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/**
 * How far his tablet (wider screens) or his whole strip (phones) rises, in the page's own
 * pixels, so it sits above the target instead of on it. 0 when it doesn't cover it, or
 * when getting above it would take more than half the page's height.
 */
function riseOver(guideEl: HTMLElement | null, target: DOMRect, phone: boolean): number {
    const tablet = phone ? guideEl : guideEl?.querySelector(".guide__tablet");
    if (!guideEl || !tablet) return 0;
    const cb = containingBlock(guideEl);
    // Where the tablet is once he's in: he may still be off to the left, sliding in.
    const at = (parseFloat(getComputedStyle(guideEl).left) || 0) * cb.scale;
    const dx = cb.x + at - guideEl.getBoundingClientRect().left;
    const t = tablet.getBoundingClientRect();
    const rise = parseFloat(getComputedStyle(guideEl).getPropertyValue("--guide-rise")) || 0;
    const resting = { left: t.left + dx, right: t.right + dx, top: t.top + rise * cb.scale, bottom: t.bottom + rise * cb.scale };
    if (!overlap(resting, target)) return 0;
    // Only if it can clear it: a target too tall to get above (a whole board) leaves him where he is.
    const up = (resting.bottom - (target.top - (phone ? 8 : 12))) / cb.scale;
    return up > 0 && up <= cb.h / cb.scale / 2 ? up : 0;
}

/**
 * Follows `target` while `active`; returns the ring (in `root`'s coordinates) and where Yugi should stand.
 * `soft` (a card in a list): nothing scrolls or rises for it, and the ring only shows while the
 * card can be seen. `onLost`: the target was on screen and has gone (the player acted on it).
 */
export function useSpotlight(root: RefObject<HTMLElement | null>, target: string | undefined, active: boolean, lineAt: number | undefined, { soft = false, onLost }: { soft?: boolean; onLost?: () => void } = {}) {
    const [spot, setSpot] = useState<Spot | null>(null);
    const [rise, setRise] = useState(0);

    useLayoutEffect(() => {
        if (!active || !target) {
            setSpot(null);
            setRise(0);
            return;
        }
        let el = findTarget(target);
        if (!el && !soft) {
            setSpot(null);
            setRise(0);
            return;
        }
        if (el && !soft) {
            el.scrollIntoView({ block: "nearest", inline: "nearest" });
            // How high he speaks, decided once per line from where the target is as he starts.
            setRise(riseOver(root.current, el.getBoundingClientRect(), window.matchMedia("(max-width: 767px)").matches));
        } else setRise(0);
        const pad = soft ? 3 : PAD;
        let frame = 0;
        let last = "";
        let gone = 0;
        const follow = () => {
            frame = requestAnimationFrame(follow);
            // A card's tile comes and goes as its list scrolls and turns pages: look again.
            if (soft && !(el?.isConnected && el.getBoundingClientRect().width > 0)) el = findTarget(target);
            const b = el?.getBoundingClientRect();
            if (!el || !b || !b.width || (soft && !inSight(el, b))) {
                if (last) {
                    last = "";
                    setSpot(null);
                }
                // A welcome's target that stays away: the player has moved on, and so does he.
                if (!soft && ++gone > 20) {
                    cancelAnimationFrame(frame);
                    onLost?.();
                }
                return;
            }
            gone = 0;
            const cb = containingBlock(root.current);
            const next = { left: (b.left - cb.x) / cb.scale - pad, top: (b.top - cb.y) / cb.scale - pad, width: b.width / cb.scale + 2 * pad, height: b.height / cb.scale + 2 * pad };
            const key = `${Math.round(next.left)},${Math.round(next.top)},${Math.round(next.width)},${Math.round(next.height)}`;
            if (key !== last) {
                last = key;
                setSpot(next);
            }
        };
        follow();
        return () => cancelAnimationFrame(frame);
        // Once per line (its `at`), not per render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active, target, lineAt]);

    return { spot, rise };
}
