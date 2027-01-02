"use client";

import { useEffect, useRef, useState } from "react";
import { meetScarab, openBugReport, scarabMet } from "@/lib/bug-report";
import "./bugs.css";

/**
 * The scarab beside the bell: report a bug. Once per device it glows, with a note of what it's for (`introduce`: when there's been
 * something to play, and nothing else is going on). Any tap puts the note away for good.
 */
export default function BugButton({ introduce }: { introduce: boolean }) {
    const button = useRef<HTMLButtonElement>(null);
    const [note, setNote] = useState(false);

    useEffect(() => {
        if (!introduce || scarabMet()) return;
        // (Both bars are on the page, one of them hidden. And the page settles first.)
        const wait = setTimeout(() => button.current?.offsetParent && setNote(true), 1500);
        return () => {
            clearTimeout(wait);
            setNote(false);
        };
    }, [introduce]);
    useEffect(() => {
        if (!note) return;
        const away = () => {
            meetScarab();
            setNote(false);
        };
        document.addEventListener("pointerdown", away);
        document.addEventListener("keydown", away);
        return () => {
            document.removeEventListener("pointerdown", away);
            document.removeEventListener("keydown", away);
        };
    }, [note]);

    return (
        <div className="relative">
            <button ref={button} type="button" className={`nav-bell ${note ? "nav-bug--lit" : ""}`} onClick={() => openBugReport()} aria-label="Report a bug" title="Report a bug">
                <svg viewBox="0 0 24 24" width="23" height="23" aria-hidden="true">
                    <path fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" d="M7.2 11 4.4 9.4 3.6 6.6M16.8 11l2.8-1.6.8-2.8M6.6 14.4H3.2M17.4 14.4h3.4M7.3 17.6l-2.6 1.6-.5 2.4M16.7 17.6l2.6 1.6.5 2.4" />
                    <path fill="currentColor" d="M8.3 6.1C8.6 4 10.1 2.8 12 2.8s3.4 1.2 3.7 3.3c-1 .7-2.3 1-3.7 1s-2.7-.3-3.7-1ZM7.3 9.8c0-.9.3-1.7.7-2.4 1.1.7 2.5 1 4 1s2.9-.3 4-1c.4.7.7 1.5.7 2.4-1.300.6-3 .9-4.700.9s-3.400-.3-4.700-.9ZM11.400 12.100v9.700c-2.700-.4-4.600-3-4.600-6.600 0-1.400.1-2.700.4-3.900 1.200.5 2.700.8 4.200.8ZM12.600 12.100v9.700c2.700-.4 4.600-3 4.600-6.600 0-1.400-.1-2.700-.4-3.900-1.200.5-2.700.8-4.200.8Z" />
                </svg>
            </button>
            {note && <div className="bug-note" role="status"><b>Found a bug?</b>Tap the scarab any time. A picture helps.</div>}
        </div>
    );
}
