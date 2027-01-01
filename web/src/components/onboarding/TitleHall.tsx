"use client";

import { useEffect, useRef } from "react";
import { asset } from "@/lib/utils";

/* The flame: 40 frames of a fire (8 across, 5 down), shared with the Bots Arena's torch. */
const COLS = 8, FRAMES = 40, FW = 88, FH = 192, FPS = 9;
/** The torch's box, in CSS: the flame's canvas covers it, and stands in the bowl. */
const W = 120, H = 230;

/**
 * The sheet in fire's colours: deep orange at the edges, yellow in the core, its faint haze dropped (the
 * arena's shader does the same). Worked out once, for both torches.
 */
let fire: Promise<HTMLCanvasElement> | null = null;
const loadFire = () => (fire ??= new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => { fire = null; reject(new Error("flame.webp")); };
    img.onload = () => {
        const sheet = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
        const ctx = sheet.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        const px = ctx.getImageData(0, 0, img.width, img.height), d = px.data;
        const step = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
        for (let i = 0; i < d.length; i += 4) {
            const l = Math.max(d[i]!, d[i + 1]!, d[i + 2]!) / 255, core = step(0.5, 1, l), white = step(0.95, 1, l) * 0.45;
            d[i] = 255;
            d[i + 1] = 84 + 104 * core + 50 * white;
            d[i + 2] = 8 + 52 * core + 120 * white;
            d[i + 3] = d[i + 3]! * step(0.16, 0.7, l);
        }
        ctx.putImageData(px, 0, 0);
        resolve(sheet);
    };
    img.src = asset("/ui/bots-arena/3d/flame.webp");
}));

/** A wall torch: a bronze bowl on its bracket, and a flame that catches after `delay` seconds. */
function Torch({ side, delay }: { side: "left" | "right"; delay: number }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const canvas = ref.current, ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;
        const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = W * dpr;
        canvas.height = H * dpr;
        let sheet: HTMLCanvasElement;
        const embers = Array.from({ length: still ? 0 : 16 }, () => ({ x: 0, y: 0, vx: 0, life: -Math.random() * 3, span: 1 }));
        const cell = (f: number, alpha: number, w: number, h: number) => {
            const n = f % FRAMES;
            ctx.globalAlpha = alpha;
            ctx.drawImage(sheet, (n % COLS) * FW, Math.floor(n / COLS) * FH, FW, FH, (W - w) / 2, H - h, w, h);
        };
        let raf = 0, begun = 0, last = 0;
        const draw = (now: number) => {
            begun ||= now;
            const t = (now - begun) / 1000 - delay, dt = Math.min(0.05, (now - last) / 1000);
            last = now;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, W, H);
            ctx.globalCompositeOperation = "lighter";
            if (still || t > 0) {
                // it catches low, flares, then settles
                const grow = still ? 1 : Math.min(1, t / 0.5) * (1 + 0.3 * Math.exp(-((t - 0.55) ** 2) / 0.05));
                const f = (still ? 0 : t * FPS) + (side === "left" ? 0 : 17), part = f % 1;
                cell(Math.floor(f), 1 - part, 84, 176 * grow);
                cell(Math.floor(f) + 1, part, 84, 176 * grow);
                for (const e of embers) {
                    e.life += dt;
                    if (e.life > e.span) Object.assign(e, { x: W / 2 + (Math.random() - 0.5) * 30, y: H - 60, vx: (Math.random() - 0.5) * 22, life: 0, span: 0.9 + Math.random() * 1.3 });
                    if (e.life < 0) continue;
                    e.x += (e.vx + Math.sin(t * 5 + e.span * 20) * 12) * dt;
                    e.y -= 95 * dt;
                    ctx.globalAlpha = Math.max(0, 1 - e.life / e.span);
                    ctx.fillStyle = "#ffb050";
                    ctx.beginPath();
                    ctx.arc(e.x, e.y, 1.3, 0, 6.283);
                    ctx.fill();
                }
            }
            if (!still) raf = requestAnimationFrame(draw);
        };
        let gone = false;
        loadFire().then((s) => { if (!gone) { sheet = s; raf = requestAnimationFrame(draw); } }, () => {});   // (no flame: the bowls still glow)
        return () => { gone = true; cancelAnimationFrame(raf); };
    }, [side, delay]);

    return (
        <div className={`ob-torch ob-torch--${side}`}>
            <div className="ob-torch__glow" style={{ animationDelay: `${delay}s, ${delay + 0.7}s` }} />
            <svg className="ob-torch__bowl" viewBox="0 0 120 150">
                <defs>
                    <linearGradient id={`ob-bronze-${side}`} x1="0" x2="1">
                        <stop offset="0" stopColor="#1c0f05" /><stop offset=".3" stopColor="#a8712c" /><stop offset=".46" stopColor="#f0c877" />
                        <stop offset=".62" stopColor="#7c4c1a" /><stop offset="1" stopColor="#170c04" />
                    </linearGradient>
                </defs>
                <g fill={`url(#ob-bronze-${side})`} stroke="#120903" strokeWidth="1.5">
                    <path d="M53 52h14l-4 78-3 16-3-16z" />
                    <path d="M44 84h32v7H44zM48 98h24v5H48z" />
                    <path d="M22 14h76c-3 24-18 40-38 42-20-2-35-18-38-42z" />
                    <rect x="17" y="7" width="86" height="10" rx="4" />
                </g>
                <ellipse cx="60" cy="8" rx="37" ry="3.5" fill="#ffb347" />
            </svg>
            <canvas ref={ref} className="ob-torch__flame" />
        </div>
    );
}

/**
 * The title's hall: the hieroglyph wall every page shows, in the dark, as two torches catch. Its wall
 * and vignette are the pages' own (GlobalBackground), so when the gloom lifts (`--open` 0 to 1 on
 * the scene, as Press Start is pressed) what's left is the menu's wall, and the menu opens on it without a cut.
 */
export default function TitleHall() {
    return (
        <div aria-hidden className="ob-hall">
            <div className="ob-hall__wall ob-hall__wall--wide" style={{ backgroundImage: `url('${asset("/ui/walls/bg-wall.webp")}')` }} />
            <div className="ob-hall__wall ob-hall__wall--tall" style={{ backgroundImage: `url('${asset("/ui/walls/bg-wall-phone.webp")}')` }} />
            <div className="ob-hall__vignette" />
            <div className="ob-hall__gloom" />
            <div className="ob-hall__torches">
                <Torch side="left" delay={0.25} />
                <Torch side="right" delay={0.6} />
            </div>
            <div className="ob-hall__night" />
        </div>
    );
}
