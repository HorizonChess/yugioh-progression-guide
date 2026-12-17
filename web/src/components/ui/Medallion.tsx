"use client";

import { useState } from "react";
import { avatarUrl } from "@/lib/auth-client";

/**
 * A duelist on a medallion: their photo, or the first letter of their name until they add one
 * (and if the photo can't be fetched). Gold for you, red for a rival. Its size is its width,
 * set where it's used.
 */
export default function Medallion({ name, userId, avatar, tone = "gold", className = "" }: {
    name: string;
    userId?: string | null;
    /** When their photo was set; null or absent without one. */
    avatar?: number | null;
    tone?: "gold" | "red";
    className?: string;
}) {
    const src = userId && avatar ? avatarUrl(userId, avatar) : null;
    const [broken, setBroken] = useState<string | null>(null);
    return (
        <span className={`medal medal--${tone} ${className}`} aria-hidden="true">
            {src && broken !== src ? <img src={src} alt="" draggable={false} onError={() => setBroken(src)} /> : <b>{name.trim().charAt(0)}</b>}
        </span>
    );
}
