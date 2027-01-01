"use client";

import { copyLimitsAt, resolveSetIndex } from "@ygo/shared";
import { useEffect, useState } from "react";
import { useProgression } from "@/context/ProgressionContext";
import { fetchAllSets } from "@/lib/api";

const NONE: ReadonlyMap<number, number> = new Map();

/** The banlist of the set the run is at: the cards held to fewer than three copies, and how many each may have. */
export function useCopyLimits(): ReadonlyMap<number, number> {
    const { series, currentSetIndex } = useProgression();
    const name = series?.currentSetName;
    const [limits, setLimits] = useState(NONE);
    useEffect(() => {
        let live = true;
        fetchAllSets().then((sets) => {
            if (live) setLimits(copyLimitsAt((sets[resolveSetIndex(sets, name ?? undefined, currentSetIndex)] ?? sets.at(-1))?.tcg_date));
        }, () => undefined);
        return () => { live = false; };
    }, [name, currentSetIndex]);
    return limits;
}
