"use client";

import { useEffect, useRef } from "react";

/**
 * A card picture scaled down once, carefully, to the exact pixels it covers on screen.
 *
 * The full card image is about twice the close-up's size. Left to the browser, that
 * shrinking is sometimes done by the graphics card (whenever the card is on its own
 * layer: tilted, fading or sliding in), which only blends neighbouring pixels and leaves
 * the small print jagged. Drawn here at its final size instead, the graphics card has
 * nothing left to shrink, tilted or not.
 *
 * Sits over the plain <img> (which stays for its alt text and as the fallback); shown
 * only once it has drawn.
 */
export default function SharpCard({ src, className = "" }: { src: string; className?: string }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const canvas = ref.current;
        if (!canvas) return;
        let gone = false;
        const img = new Image();
        img.decoding = "async";
        const draw = () => {
            if (gone || !img.naturalWidth) return;
            // The laid-out size, not the on-screen box: the card may be mid-animation.
            const w = Math.round(canvas.offsetWidth * devicePixelRatio), h = Math.round(canvas.offsetHeight * devicePixelRatio);
            // Nothing to gain when the picture isn't being shrunk.
            if (!w || !h || w >= img.naturalWidth) return canvas.removeAttribute("data-drawn");
            if (canvas.width !== w || canvas.height !== h) {
                canvas.width = w;
                canvas.height = h;
            }
            const ctx = canvas.getContext("2d");
            if (!ctx) return;
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(img, 0, 0, w, h);
            canvas.setAttribute("data-drawn", "");
        };
        img.onload = draw;
        img.src = src;
        const watch = new ResizeObserver(draw);
        watch.observe(canvas);
        // Browser zoom, or a move to a screen with another pixel density.
        addEventListener("resize", draw);
        return () => {
            gone = true;
            img.onload = null;
            watch.disconnect();
            removeEventListener("resize", draw);
        };
    }, [src]);
    return <canvas ref={ref} className={`sharp-card ${className}`} aria-hidden="true" />;
}
