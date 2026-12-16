"use client";

import { useEffect } from "react";

/**
 * Tells the image-ready script (app/layout.tsx) that React has taken over the page, so it
 * may mark images on the elements themselves from here on. Renders nothing.
 */
export default function ImageReady() {
    useEffect(() => {
        (window as unknown as { __imgReady?: () => void }).__imgReady?.();
    }, []);
    return null;
}
