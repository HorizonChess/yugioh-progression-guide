"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/context/AuthContext";
import { useProgression } from "@/context/ProgressionContext";
import { fetchNotifications, listInvites, liveNotifications, markNotificationsRead, type AppNotification, type Invite } from "@/lib/duo-client";
import { uiMoment } from "@/lib/ui-sound";

interface NotificationsContextType {
    notifications: AppNotification[];
    unread: number;
    /** Invites by name waiting for an answer. */
    invites: Invite[];
    markAllRead: () => void;
    refreshInvites: () => Promise<void>;
}

const NotificationsContext = createContext<NotificationsContextType | undefined>(undefined);

const KEEP = 30;
interface Inbox {
    userId: string;
    notifications: AppNotification[];
    unread: number;
    invites: Invite[];
}

/**
 * A signed-in player's notifications: loaded once, then kept current over a
 * WebSocket. A rival's move also refreshes the series it happened in.
 */
export function NotificationsProvider({ children }: { children: ReactNode }) {
    const userId = useAuth().user?.id ?? null;
    const { refresh } = useProgression();
    const [inbox, setInbox] = useState<Inbox | null>(null);

    // The socket outlives renders; it reaches the latest refresh through this ref.
    const onEvent = useRef<(n: AppNotification) => void>(() => undefined);
    const refreshInvites = useCallback(async () => {
        if (!userId) return;
        const invites = await listInvites().catch(() => null);
        if (invites) setInbox((prev) => prev && prev.userId === userId ? { ...prev, invites } : prev);
    }, [userId]);
    useEffect(() => {
        onEvent.current = (n) => {
            void refresh(n.seriesId).catch(() => undefined);
            if (n.type === "invite") void refreshInvites();
        };
    }, [refresh, refreshInvites]);

    useEffect(() => {
        if (!userId) return;
        let cancelled = false;
        const known = new Set<string>();
        void Promise.all([fetchNotifications(), listInvites()])
            .then(([{ notifications, unread }, invites]) => {
                for (const n of notifications) if (!n.read) known.add(n.id);
                if (!cancelled) setInbox({ userId, notifications, unread, invites });
            })
            .catch(() => undefined);
        const stop = liveNotifications((n) => {
            // (One that takes the place of another still unread comes under the same id, and isn't heard again.)
            const again = known.has(n.id);
            known.add(n.id);
            setInbox((prev) => prev && { ...prev, notifications: [n, ...prev.notifications.filter((o) => o.id !== n.id)].slice(0, KEEP), unread: prev.unread + (again ? 0 : 1) });
            // Here, not in the bell: the page has two of those, one for each of its top bars.
            if (!again) uiMoment("notify");
            onEvent.current(n);
        });
        return () => {
            cancelled = true;
            stop();
        };
    }, [userId]);

    const current = inbox && inbox.userId === userId ? inbox : null;
    const markAllRead = () => {
        if (!current?.unread) return;
        setInbox({ ...current, unread: 0, notifications: current.notifications.map((n) => ({ ...n, read: true })) });
        void markNotificationsRead().catch(() => undefined);
    };

    return (
        <NotificationsContext.Provider
            value={{ notifications: current?.notifications ?? [], unread: current?.unread ?? 0, invites: current?.invites ?? [], markAllRead, refreshInvites }}
        >
            {children}
        </NotificationsContext.Provider>
    );
}

export function useNotifications() {
    const context = useContext(NotificationsContext);
    if (!context) throw new Error("useNotifications must be used within a NotificationsProvider");
    return context;
}
