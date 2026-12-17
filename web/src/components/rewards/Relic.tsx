"use client";

import { useEffect, useState } from "react";
import type { PrizeId } from "@/lib/rewards";
import { LOCK, relicFor } from "@/components/rewards/relics";

/**
 * A prize's relic. `opening` plays its opening (the lid lifts, the seal comes
 * away) once the frames have loaded; `ready` fetches them ahead of the claim.
 */
export default function Relic({ prizeId, locked = false, opening = false, ready = false }: { prizeId: PrizeId; locked?: boolean; opening?: boolean; ready?: boolean }) {
    const { still, opening: frames } = relicFor(prizeId);
    const [loaded, setLoaded] = useState<string | null>(null);
    useEffect(() => {
        if (!frames || !(ready || opening)) return;
        const img = new Image();
        img.onload = () => setLoaded(frames);
        img.src = frames;
        return () => {
            img.onload = null;
        };
    }, [frames, ready, opening]);
    const playing = opening && !!frames && loaded === frames;
    return (
        <>
            <span className={`rw-relic ${playing ? "is-opening" : ""}`} aria-hidden="true">
                { }
                <img className="rw-art" src={still} alt="" draggable={false} />
                {playing && <span className="rw-frames" style={{ backgroundImage: `url(${frames})` }} />}
            </span>
            { }
            {locked && <img className="rw-lock" src={LOCK} alt="" aria-hidden="true" draggable={false} />}
        </>
    );
}
