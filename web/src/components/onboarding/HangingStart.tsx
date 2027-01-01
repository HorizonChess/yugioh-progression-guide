"use client";

import { useEffect, useRef } from "react";
import { asset } from "@/lib/utils";
import { createChain, stepChain, type Pins } from "@/lib/chain-physics";
import { drawChain, GOLD } from "@/lib/chain-draw";

const STEP = 1000 / 60;
/** The chains' canvas: how wide each is, and how far past the plate's rim it runs. */
const CW = 64, TOP = 8, LAP = 12;

/**
 * Press Start: the game's gold cartouche, hung from the title's beam on two of the timeline's chains.
 * It drops in and swings to rest; passing the pointer over it sets it swaying.
 */
export default function HangingStart() {
    const rig = useRef<HTMLDivElement>(null);
    const plate = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        const box = rig.current, button = plate.current;
        const canvases = [...(box?.querySelectorAll("canvas") ?? [])];
        if (!box || !button || canvases.length !== 2) return;
        const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const h = canvases[0]!.clientHeight;
        for (const c of canvases) Object.assign(c, { width: CW * dpr, height: h * dpr });
        const drop = h - TOP - LAP;
        // the plate hangs as a pendulum: x its sideways swing, y how far it still is from rest
        let x = 0, vx = still ? 0 : 2.2, y = still ? 0 : -drop * 0.6, vy = 0;
        const pins = (): Pins => ({ ax: CW / 2, ay: TOP, bx: CW / 2 + x, by: TOP + drop + y });
        const links = Math.max(5, Math.round(drop / 12) | 1);
        const chains = canvases.map(() => createChain({ ax: CW / 2, ay: TOP, bx: CW / 2, by: TOP + drop }, links, 1.01));
        const contexts = canvases.map((c) => c.getContext("2d")!);
        const draw = () => {
            chains.forEach((c, i) => drawChain(contexts[i]!, c, GOLD, CW, h, dpr));
            button.style.translate = `${x.toFixed(2)}px ${y.toFixed(2)}px`;
        };
        if (still) {
            for (let i = 0; i < 200; i++) for (const c of chains) stepChain(c, pins());
            draw();
            return;
        }
        let raf = 0, last = performance.now(), acc = 0;
        const tick = (now: number) => {
            acc = Math.min(acc + now - last, STEP * 4);
            last = now;
            let energy = 0;
            while (acc >= STEP) {
                acc -= STEP;
                vx = (vx - x * 0.006) * 0.985;
                x += vx;
                if (y < 0 || vy < 0) {
                    vy += 0.9;
                    y += vy;
                    if (y >= 0) { y = 0; vy = vy > 2 ? -vy * 0.28 : 0; }   // the chains pull taut
                }
                for (const c of chains) energy = Math.max(energy, stepChain(c, pins()));
            }
            draw();
            const resting = Math.abs(vx) < 0.01 && Math.abs(x) < 0.15 && y === 0 && vy === 0 && energy < 0.002;
            raf = resting ? 0 : requestAnimationFrame(tick);
        };
        const wake = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } };
        const sway = (e: PointerEvent) => {
            if (e.pointerType !== "mouse") return;
            vx = Math.max(-1.6, Math.min(1.6, vx + Math.max(-4, Math.min(4, e.movementX)) * 0.05));
            wake();
        };
        box.addEventListener("pointermove", sway);
        wake();
        return () => { box.removeEventListener("pointermove", sway); cancelAnimationFrame(raf); };
    }, []);

    return (
        <div ref={rig} className="ob-hang">
            <canvas aria-hidden className="ob-hang__chain ob-hang__chain--left" />
            <canvas aria-hidden className="ob-hang__chain ob-hang__chain--right" />
            {["left", "right"].map((side) => <img key={side} src={asset("/ui/title/collar.webp")} alt="" className={`ob-hang__collar ob-hang__collar--${side}`} />)}
            {/* Its click bubbles to the title's, which starts. */}
            <button ref={plate} type="button" className="cartouche-btn ob-press" style={{ backgroundImage: `url('${asset("/ui/buttons/cartouche.webp")}')` }}>
                <span className="cartouche-btn__label">Press Start</span>
            </button>
        </div>
    );
}
