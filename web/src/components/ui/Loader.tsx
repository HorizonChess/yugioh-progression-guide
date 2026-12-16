"use client";

import { useEffect, useRef } from "react";
import "./loading-mark.css";

const COUNT = 12;
/** How far apart the cards of the pile lie, in px of the unscaled deck. */
const GAP = 2.6;
const BACK = `${process.env.NEXT_PUBLIC_IMAGE_HOST ?? ""}/cards/back_high.jpg`;

const spread = (a: number) => (Math.random() * 2 - 1) * a;
const pick = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));
const smooth = (v: number) => {
    const k = Math.max(0, Math.min(1, v));
    return k * k * (3 - 2 * k);
};

type Pose = [x: number, y: number, z: number, turn: number];
type Cut = { from: number; ids: number[]; u: number; seconds: number; reach: number; side: number; turn: number };

/**
 * Shuffles the cards of `deck` for as long as it is mounted; returns the stop.
 *
 * Cut after cut: a packet is pulled out of the pile and swung onto the top in ONE rounded sweep
 * (out, up and back are a single curve, not three moves), and before it has quite settled the next
 * packet is already leaving. Every card chases its place on a stiff, critically damped spring,
 * which rounds whatever corners are left and never lets the pile spread. Nothing is on a fixed
 * beat: which packet, how big, how far and how fast all change from cut to cut.
 */
function shuffle(deck: HTMLElement): () => void {
    const els = Array.from(deck.querySelectorAll<HTMLElement>(".loader__card"));
    const pos: Pose[] = els.map((_, i) => [0, 0, i * GAP, 0]);
    const vel: Pose[] = els.map(() => [0, 0, 0, 0]);
    /** Bottom to top; the flying packet keeps its old place until it lands. */
    let order = els.map((_, i) => i);
    let cut: Cut | null = null;
    let wait = 300;
    let lastSize = 0;
    const K = 760, C = 2 * Math.sqrt(K);

    const begin = () => {
        const size = pick(3, 6);
        // Never out of the packet that is still landing.
        const from = pick(0, COUNT - size - Math.max(lastSize, 1));
        cut = { from, ids: order.slice(from, from + size), u: 0, seconds: (430 + Math.random() * 110 + size * 12) / 1000, reach: 84 + spread(6), side: 9 + spread(6), turn: 3 + spread(3) };
        lastSize = size;
    };
    const chase = (id: number, to: Pose, s: number) => {
        const p = pos[id], v = vel[id];
        if (!p || !v) return;
        for (const a of [0, 1, 2, 3] as const) {
            v[a] += (K * (to[a] - p[a]) - C * v[a]) * s;
            p[a] += v[a] * s;
        }
    };
    const step = (s: number) => {
        if (!cut) {
            wait -= s * 1000;
            if (wait <= 0) begin();
        } else {
            cut.u += s / cut.seconds;
            if (cut.u >= 0.84) {
                // Close enough: it belongs to the pile again and settles on its own, while the next one leaves.
                const landed = cut.ids;
                order = order.filter((id) => !landed.includes(id)).concat(landed);
                cut = null;
                wait = Math.random() < 0.25 ? 60 + Math.random() * 120 : 0;
                if (wait <= 0) begin();
            }
        }
        const now: Cut | null = cut;
        const flying = now ? now.ids : [];
        const rest = order.filter((id) => !flying.includes(id));
        const out = now ? Math.sin(Math.PI * now.u) : 0;
        rest.forEach((id, n) => {
            // What lies above the packet rides on it until it has left, then sinks the short way down.
            const lifted = now && n >= now.from && now.u < 0.27 ? now.ids.length : 0;
            chase(id, [0, 0, (n + lifted) * GAP, 0], s);
        });
        if (now) {
            const base = now.from + (rest.length - now.from) * smooth((now.u - 0.27) / 0.4);
            flying.forEach((id, n) => chase(id, [now.reach * out, -now.side * out, (base + n) * GAP + 9 * smooth((now.u - 0.24) / 0.2) * out, now.turn * out], s));
        }
    };

    let last: number | null = null;
    let raf = 0;
    const frame = (time: number) => {
        // A tab left in the background comes back with one long frame: don't replay it.
        let ms = last === null ? 16 : Math.min(time - last, 64);
        last = time;
        // Small steps keep the springs steady.
        for (; ms > 0; ms -= 4) step(Math.min(ms, 4) / 1000);
        els.forEach((el, i) => {
            const p = pos[i];
            if (p) el.style.transform = `translate3d(${p[0]}px, ${p[1]}px, ${Math.max(0, p[2])}px) rotateZ(${p[3]}deg)`;
        });
        raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
}

/**
 * The app's loading mark, wherever a screen is waiting on something: a deck lying on the table,
 * seen at an angle, being cut over and over (see `shuffle`). The cards wear the real card back.
 * `label` is what's being waited for ("Shuffling the decks"), shown under it with dots that count
 * up; `small` is for a panel inside a screen. With reduced motion the deck just lies there.
 */
export default function Loader({ label = "Loading", small = false }: { label?: string; small?: boolean }) {
    const deck = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!deck.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        return shuffle(deck.current);
    }, []);
    return (
        <div className={`loader ${small ? "loader--small" : ""}`} role="status" aria-live="polite">
            <div className="loader__table" aria-hidden="true">
                <div ref={deck} className="loader__deck">
                    <span className="loader__shadow" />
                    {Array.from({ length: COUNT }, (_, i) => (
                        <span key={i} className="loader__card" style={{ backgroundImage: `url(${BACK})`, transform: `translate3d(0, 0, ${i * GAP}px)` }} />
                    ))}
                </div>
            </div>
            <span className="loader__label">{label.replace(/[.…\s]+$/, "")}<span className="loader__dots" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span></span>
        </div>
    );
}
