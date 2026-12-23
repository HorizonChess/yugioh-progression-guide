"use client";

import { useEffect, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { musicPlays, onSoundChange } from "@/components/packs/stage/fx";
import { moodFor, playMusic, stopMusic } from "@/lib/music";

/** What counts as the player touching the page. (A finger's pointerdown doesn't, to some browsers; its pointerup does.) */
const TOUCHES = ["pointerdown", "pointerup", "keydown"] as const;

/**
 * Keeps the background music going from page to page, with tracks of their own for the Bots Arena
 * and for a duel. It starts at the first
 * touch, stops with "Music" (or all sound) in the menu's Options, and is silent while the tab or
 * the app isn't in view.
 */
export default function BackgroundMusic() {
    const on = useSyncExternalStore(onSoundChange, musicPlays, () => false);
    const mood = moodFor(usePathname());
    useEffect(() => {
        if (!on) return;
        let started = false;
        const start = () => {
            if (started || document.hidden || navigator.userActivation?.hasBeenActive === false) return;
            // (Asked again at each touch until it's heard: an ask before the first touch may never be answered.)
            void playMusic(mood).then((ok) => {
                if (ok) started = true;
            });
        };
        const onVisible = () => {
            if (document.hidden) {
                started = false;
                stopMusic();
            } else start();
        };
        start();
        for (const t of TOUCHES) document.addEventListener(t, start, { capture: true, passive: true });
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            for (const t of TOUCHES) document.removeEventListener(t, start, true);
            document.removeEventListener("visibilitychange", onVisible);
            stopMusic();
        };
    }, [on, mood]);
    return null;
}
