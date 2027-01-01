"use client";

import { useCallback, useMemo } from "react";
import { useProgression } from "@/context/ProgressionContext";
import { tourDid, tourStep, type TourStep, type WelcomeContext } from "@/lib/guide/welcome";

/**
 * The first-run tour, for the run in play: who it's for (so Yugi's lines name the rival and
 * the packs), and `did`, for a screen to say the player has done its part. He then leads on
 * to the next screen, a moment later so the screen's own welcome comes first.
 */
export function useTour() {
    const { series, activeSeriesId: run, currentSetIndex, rivalName: rival } = useProgression();
    const mode = series?.mode;
    const duels = series?.matchHistory.length ?? 0;
    const packs = series?.rules.packsPerSet;
    const who = useMemo<WelcomeContext>(() => ({ mode, stage: currentSetIndex, packs, rival, duels }), [mode, currentSetIndex, packs, rival, duels]);
    const did = useCallback(
        (step: TourStep, { quiet = false, only = false, wait = 1500 }: { quiet?: boolean; only?: boolean; wait?: number } = {}) => {
            // `only`: just a visit, which counts only when the tour had led here.
            if (only) return run && tourStep(run) === step ? setTimeout(() => tourDid(step, run, who), wait) : undefined;
            return void tourDid(step, run, who, { quiet, wait });
        },
        [run, who],
    );
    return { run, who, did };
}
