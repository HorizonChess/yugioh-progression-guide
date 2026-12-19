"use client";

import { useEffect } from "react";
import { soundFor, uiSound, wakeUiSound } from "@/lib/ui-sound";

/** Gives every control in the app its sound, with one listener on the page (lib/ui-sound.ts). */
export default function UiSound() {
    useEffect(() => {
        const onClick = (e: MouseEvent) => {
            const name = e.target instanceof Element ? soundFor(e.target) : null;
            if (name) uiSound(name);
        };
        // Awake before the first click lands, so that click is heard too.
        const wake = () => wakeUiSound();
        document.addEventListener("click", onClick, true);
        document.addEventListener("pointerdown", wake, { capture: true, passive: true });
        return () => {
            document.removeEventListener("click", onClick, true);
            document.removeEventListener("pointerdown", wake, true);
        };
    }, []);
    return null;
}
