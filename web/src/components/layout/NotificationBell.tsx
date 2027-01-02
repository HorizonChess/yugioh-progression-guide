"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useNotifications } from "@/context/NotificationsContext";
import { describeNotification, type AppNotification } from "@/lib/duo-client";
import { useOpenNotification } from "@/lib/open-notification";
import { disablePush, enablePush, pushStatus, type PushStatus } from "@/lib/push-client";
import { uiMoment } from "@/lib/ui-sound";

/** The nav bar's bell: a rival's moves, newest first, each leading to where it's answered. */
export default function NotificationBell() {
    const { notifications, unread, markAllRead } = useNotifications();
    const openNotification = useOpenNotification();
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    // A new notification arriving is heard (not the ones already waiting when the page loads).
    const heard = useRef<number | null>(null);
    useEffect(() => {
        if (heard.current !== null && unread > heard.current) uiMoment("notify");
        heard.current = unread;
    }, [unread]);

    // New ones stay marked while the list is open, and count as read once it closes.
    const close = useCallback(() => {
        setOpen(false);
        markAllRead();
    }, [markAllRead]);

    // A click or tap anywhere else, or Escape, closes it too.
    useEffect(() => {
        if (!open) return;
        const outside = (e: PointerEvent) => !root.current?.contains(e.target as Node) && close();
        const escape = (e: KeyboardEvent) => e.key === "Escape" && close();
        document.addEventListener("pointerdown", outside);
        document.addEventListener("keydown", escape);
        return () => {
            document.removeEventListener("pointerdown", outside);
            document.removeEventListener("keydown", escape);
        };
    }, [open, close]);

    const go = (n: AppNotification) => {
        close();
        void openNotification(n);
    };

    return (
        <div ref={root} className="relative">
            <button
                type="button"
                onClick={() => (open ? close() : setOpen(true))}
                aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
                aria-expanded={open}
                className="nav-bell"
            >
                <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor" aria-hidden>
                    <path d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5.5-6.84V3a1.5 1.5 0 0 0-3 0v1.16A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Z" />
                </svg>
                {unread > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-red-600 text-white text-[11px] font-bold leading-5 text-center">
                        {unread > 9 ? "9+" : unread}
                    </span>
                )}
            </button>
            {open && (
                <div role="dialog" aria-label="Notifications" className="notices">
                    {notifications.length === 0 ? (
                        <p className="notices__none">Nothing yet. Your rival&apos;s moves show up here.</p>
                    ) : (
                        <ul>
                            {notifications.map((n) => (
                                <li key={n.id}>
                                    <button
                                        type="button"
                                        onClick={() => void go(n)}
                                        className={`notices__one ${n.read ? "" : "notices__one--new"}`}
                                    >
                                        {describeNotification(n)}
                                        <small>{new Date(n.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</small>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                    <PushToggle />
                </div>
            )}
        </div>
    );
}

/** The bell's foot: these as notifications on this device, even with the game closed. */
function PushToggle() {
    const [status, setStatus] = useState<PushStatus | null>(null);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        void pushStatus().then(setStatus, () => setStatus("unsupported"));
    }, []);
    if (!status || status === "unsupported") return null;

    const flip = async () => {
        setBusy(true);
        setFailed(false);
        try {
            setStatus(await (status === "on" ? disablePush() : enablePush()));
        } catch {
            setFailed(true);
            setStatus(await pushStatus().catch(() => "off" as const));
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="notices__foot">
            {status === "install" ? (
                <p>To get these on your iPhone even with the game closed, add it to your Home Screen (Share, then Add to Home Screen) and open it from there.</p>
            ) : status === "blocked" ? (
                <p>Notifications are blocked for this site. Allow them in your browser&apos;s site settings to get these on this device.</p>
            ) : (
                <div>
                    <span>
                        {failed
                            ? "This browser couldn't turn them on (a private window can't get them). Try again?"
                            : status === "on" ? "These come to this device too, even with the game closed." : "Get these on this device, even with the game closed?"}
                    </span>
                    <button type="button" disabled={busy} onClick={() => void flip()} className="ps-btn">
                        {status === "on" ? "Turn off" : "Turn on"}
                    </button>
                </div>
            )}
        </div>
    );
}
