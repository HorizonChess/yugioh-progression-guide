"use client";

import { useEffect, useRef, useState } from "react";

export interface Scenes { mine: number; theirs: number }

/** How long a passing state has to last before it's shown, and the longest a picture is waited for (ms). */
const PASSING = 600, PICTURE = 900;

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const picture = (src: string) => { const img = new Image(); img.src = src; return img.decode().catch(() => undefined); };

/**
 * The Field Spells whose pictures are the battlefield, changed in one go. When one takes the other's place there's a moment
 * with both on the table, or with none: shown as it is, the new picture opens on half the table and jumps to all of it. So
 * under the rules that allow only one (`alone`) both are never shown, none only once that lasts, and a new picture opens
 * when it's there to be seen.
 */
export function useScenes(mine: number, theirs: number, alone: boolean, src: (code: number) => string): Scenes {
    const [shown, setShown] = useState<Scenes>({ mine, theirs });
    const now = useRef(shown);
    useEffect(() => {
        const was = now.current;
        if ((was.mine === mine && was.theirs === theirs) || (alone && mine && theirs)) return;
        let over = false;
        const passing = !mine && !theirs;
        const fresh = [mine, theirs].filter((c) => c && c !== was.mine && c !== was.theirs);
        void Promise.all([wait(passing ? PASSING : 0), Promise.race([Promise.all(fresh.map((c) => picture(src(c)))), wait(PICTURE)])]).then(() => {
            if (!over) setShown((now.current = { mine, theirs }));
        });
        return () => { over = true; };
    }, [mine, theirs, alone, src]);
    return shown;
}
