"use client";

import { useEffect, useRef } from "react";
import { startFlame } from "@/lib/shadow-flame";

/** The violet fire behind the current pack in a shadow match (lib/shadow-flame.ts). It goes just before the pack's frame, which it burns around. */
export default function PackFlame() {
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const el = box.current, frame = el?.nextElementSibling;
        if (!el || !(frame instanceof HTMLElement)) return;
        // (a canvas of its own each time: one whose drawing was given up can't be drawn on again)
        const c = document.createElement("canvas");
        el.appendChild(c);
        const stop = startFlame(c, frame);
        return () => { stop?.(); c.remove(); };
    }, []);
    return <div ref={box} aria-hidden className="pack-flame" />;
}
