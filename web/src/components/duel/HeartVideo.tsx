"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { duckMusic } from "@/lib/music";

/** "Pot of Greed lets you draw 4?!", by Dunwall Dev: what the small "i" on one of Yugi's bent draws opens (see DuelLogLine). */
const VIDEO = "zKvGeO3-rd4";

/** YouTube's own player over the duel; nothing is asked of YouTube until this is opened. */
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
                <iframe src={`https://www.youtube-nocookie.com/embed/${VIDEO}?autoplay=1&playsinline=1&rel=0`} title="Pot of Greed lets you draw 4?!" allow="autoplay; encrypted-media; fullscreen" referrerPolicy="strict-origin-when-cross-origin" />
                <button ref={close} type="button" className="heart-video__close" onClick={onClose} aria-label="Close the video">✕</button>
            </div>
        </div>,
        document.body,
    );
}
