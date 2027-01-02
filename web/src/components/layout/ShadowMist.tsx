"use client";

import { useEffect, useRef, useState } from "react";
import { asset } from "@/lib/utils";
import { startMist } from "@/lib/shadow-mist";
import { useIsPhone } from "@/lib/useIsPhone";

/** The violet mist over the wall, in a shadow match (lib/shadow-mist.ts). It fades in once it's ready. */
function Mist({ lit }: { lit: string }) {
    const box = useRef<HTMLDivElement>(null);
    const [shown, setShown] = useState(false);
    useEffect(() => {
        // (a canvas of its own each time: one whose drawing was given up can't be drawn on again)
        const c = document.createElement("canvas");
        c.className = "shadow-mist__canvas";
        box.current?.appendChild(c);
        const stop = startMist(c, lit, () => setShown(true));
        return () => { stop?.(); c.remove(); };
    }, [lit]);
    return <div ref={box} aria-hidden className={`shadow-mist ${shown ? "is-shown" : ""}`} />;
}

export default function ShadowMist() {
    const phone = useIsPhone();
    const lit = asset(`/ui/walls/bg-wall${phone ? "-phone" : ""}-lit.webp`);
    return <Mist key={lit} lit={lit} />;
}
