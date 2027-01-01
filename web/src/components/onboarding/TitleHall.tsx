"use client";

import { useEffect, useRef } from "react";
import { asset } from "@/lib/utils";

/* The flame (scripts/images/title-art.mjs): 48 frames that loop, 8 across and 6 down. */
const COLS = 8, FRAMES = 48, FW = 200, FH = 400, FPS = 22;

let sheet: Promise<HTMLImageElement> | null = null;
const loadSheet = () => (sheet ??= new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => { sheet = null; reject(new Error("flame.webp")); };
    img.src = asset("/ui/title/flame.webp");
}));

/** A torch's flame, standing on the coals of one of the hall's painted torches. It catches after `delay` seconds. */
function Flame({ side, delay }: { side: "left" | "right"; delay: number }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const canvas = ref.current, ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;
        const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        let fire: HTMLImageElement, raf = 0, begun = 0, last = 0, gone = false;
        const embers = Array.from({ length: still ? 0 : 14 }, () => ({ x: 0, y: 0, vx: 0, life: -Math.random() * 3, span: 1 }));
        const cell = (n: number, alpha: number, grow: number) => {
            ctx.globalAlpha = alpha;
            ctx.drawImage(fire, (n % COLS) * FW, Math.floor(n / COLS) * FH, FW, FH, 0, FH * (1 - grow), FW, FH * grow);
        };
        const draw = (now: number) => {
            begun ||= now;
            const t = (now - begun) / 1000 - delay, dt = Math.min(0.05, (now - last) / 1000);
            last = now;
            ctx.clearRect(0, 0, FW, FH);
            if (still || t > 0) {
                // it catches low, flares, then settles
                const grow = still ? 1 : Math.min(1, t / 0.45) * (1 + 0.18 * Math.exp(-((t - 0.55) ** 2) / 0.05));
                const f = (still ? 0 : t * FPS) + (side === "left" ? 0 : 21), part = f % 1;
                ctx.globalCompositeOperation = "lighter";
                cell(Math.floor(f) % FRAMES, 1 - part, Math.min(1, grow));
                cell((Math.floor(f) + 1) % FRAMES, part, Math.min(1, grow));
                for (const e of embers) {
                    e.life += dt;
                    if (e.life > e.span) Object.assign(e, { x: FW / 2 + (Math.random() - 0.5) * 50, y: FH * 0.7, vx: (Math.random() - 0.5) * 34, life: 0, span: 0.9 + Math.random() * 1.4 });
                    if (e.life < 0) continue;
                    e.x += (e.vx + Math.sin(t * 5 + e.span * 20) * 18) * dt;
                    e.y -= 150 * dt;
                    ctx.globalAlpha = Math.max(0, 1 - e.life / e.span);
                    ctx.fillStyle = "#ff9a3c";
                    ctx.beginPath();
                    ctx.arc(e.x, e.y, 1.1, 0, 6.283);
                    ctx.fill();
                }
            }
            if (!still) raf = requestAnimationFrame(draw);
        };
        loadSheet().then((img) => { if (!gone) { fire = img; raf = requestAnimationFrame(draw); } }, () => {});   // (no flame: the coals still glow)
        return () => { gone = true; cancelAnimationFrame(raf); };
    }, [side, delay]);
    return (
        <div className={`ob-flame ob-flame--${side}`}>
            <div className="ob-flame__glow" />
            <canvas ref={ref} width={FW} height={FH} />
        </div>
    );
}

/**
 * The title's hall: the hieroglyph wall every page shows, in the dark, as two torches catch and light it.
 * The lit wall is a render of that same wall (tools/blender/render_title.py), laid exactly over it: so as
 * Press Start is pressed (`--open` 0 to 1 on the scene) it fades away to the menu's own wall and vignette
 * (GlobalBackground's), and the menu opens on it without a cut.
 */
export default function TitleHall() {
    return (
        <div aria-hidden className="ob-hall">
            <div className="ob-hall__wall ob-hall__wall--wide" style={{ backgroundImage: `url('${asset("/ui/walls/bg-wall.webp")}')` }} />
            <div className="ob-hall__wall ob-hall__wall--tall" style={{ backgroundImage: `url('${asset("/ui/walls/bg-wall-phone.webp")}')` }} />
            <div className="ob-hall__vignette" />
            <div className="ob-hall__gloom" />
            <div className="ob-hall__stage">
                <picture>
                    <source media="(max-aspect-ratio: 5/4)" srcSet={asset("/ui/title/hall-tall.webp")} />
                    <img src={asset("/ui/title/hall-wide.webp")} alt="" className="ob-hall__lit" />
                </picture>
                <div className="ob-hall__dim" />
                <Flame side="left" delay={0.6} />
                <Flame side="right" delay={0.8} />
            </div>
            <div className="ob-hall__hush" />
            <div className="ob-hall__night" />
        </div>
    );
}
