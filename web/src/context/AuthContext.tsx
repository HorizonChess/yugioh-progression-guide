"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import type { PublicUser } from "@ygo/shared";
import { getMe, lastUser, rememberUser, signOut as signOutRequest } from "@/lib/auth-client";

interface AuthContextType {
    /** The signed-in account, or null for a guest. */
    user: PublicUser | null;
    loading: boolean;
    /** The server can't be reached: the account is the one last signed in here, and it's being tried again. */
    offline: boolean;
    /** Records an account the sign-in forms just signed into. */
    signedIn: (user: PublicUser) => void;
    signOut: () => Promise<void>;
}

const RETRY_MS = 5000;

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
    const [user, setUser] = useState<PublicUser | null>(null);
    const [loading, setLoading] = useState(true);
    const [offline, setOffline] = useState(false);
    // Re-checked on reaching the title or the menu, so signing in elsewhere shows up there.
    const pathname = usePathname();
    const checkpoint = pathname === "/" ? "title" : pathname.startsWith("/menu") ? "menu" : "game";

    useEffect(() => {
        let cancelled = false;
        let retry: ReturnType<typeof setTimeout> | undefined;
        const ask = async () => {
            const me = await getMe();
            if (cancelled) return;
            if (me === "unreachable") {
                // Not signed out, as far as anyone knows: whoever was here stays.
                const last = lastUser();
                setUser((prev) => prev ?? last);
                setOffline(!!last);
                retry = setTimeout(() => void ask(), RETRY_MS);
            } else {
                // (The one remembered has no email: the real one takes its place.)
                setUser((prev) => (prev?.id === me?.id && prev?.email ? prev : me));
                setOffline(false);
                rememberUser(me);
            }
            setLoading(false);
        };
        void ask();
        return () => {
            cancelled = true;
            clearTimeout(retry);
        };
    }, [checkpoint]);

    const signedIn = (me: PublicUser) => {
        rememberUser(me);
        setOffline(false);
        setUser(me);
    };

    const signOut = async () => {
        await signOutRequest();
        rememberUser(null);
        setUser(null);
    };

    return <AuthContext.Provider value={{ user, loading, offline, signedIn, signOut }}>
            {children}
            {offline && <p role="status" className="offline-note">Can&apos;t reach the server. Trying again…</p>}
        </AuthContext.Provider>;
}

export function useAuth() {
    const context = useContext(AuthContext);
    if (!context) throw new Error("useAuth must be used within an AuthProvider");
    return context;
}
