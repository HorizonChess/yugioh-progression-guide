"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { asset } from "@/lib/utils";
import { duckMusic } from "@/lib/music";

/** What the small "i" on one of Yugi's bent draws plays (DuelLogLine), over the duel: a clip of our own hosting, fetched only once it's opened. */
export default function HeartVideo({ onClose }: { onClose: () => void }) {
    const close = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        const back = document.activeElement as HTMLElement | null;
        close.current?.focus();
        duckMusic(true);
        return () => {
            duckMusic(false);
            back?.focus?.();
        };
    }, []);
    useEffect(() => {
        const key = (e: KeyboardEvent) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            onClose();
        };
        window.addEventListener("keydown", key, true);
        return () => window.removeEventListener("keydown", key, true);
    }, [onClose]);
    return createPortal(
        <div className="heart-video" role="dialog" aria-modal="true" aria-label="A video" onClick={onClose}>
            <div className="heart-video__frame" onClick={(e) => e.stopPropagation()}>
                <video src={asset("/videos/pot-of-greed.mp4")} autoPlay playsInline controls aria-label="Pot of Greed lets you draw 4?!" />
                <button ref={close} type="button" className="heart-video__close" onClick={onClose} aria-label="Close the video">✕</button>
            </div>
        </div>,
        document.body,
    );
}
