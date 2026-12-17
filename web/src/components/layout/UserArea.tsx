"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useProgression } from "@/context/ProgressionContext";
import { removeAvatar, setAvatar } from "@/lib/auth-client";
import { shrinkPhoto } from "@/lib/avatar";
import Medallion from "@/components/ui/Medallion";

/**
 * The duelist's own corner of the bar: their medallion (photo or initial), which opens a panel
 * under it: who they are, their photo (accounts only: a rival sees it), the guide's switch, and
 * the way out. Closes on a tap outside or Escape.
 */
export default function UserArea() {
    const { user, signedIn, signOut } = useAuth();
    const { isGuideVisible, setGuideVisible } = useProgression();
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const root = useRef<HTMLDivElement>(null);
    const file = useRef<HTMLInputElement>(null);
    const name = user?.duelistName ?? "Guest";

    useEffect(() => {
        if (!open) return;
        const outside = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
        const escape = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
        document.addEventListener("pointerdown", outside);
        document.addEventListener("keydown", escape);
        return () => {
            document.removeEventListener("pointerdown", outside);
            document.removeEventListener("keydown", escape);
        };
    }, [open]);

    /** Saves a change of photo, and shows the account as the server has it now. */
    const save = async (change: () => ReturnType<typeof setAvatar>) => {
        setBusy(true);
        setProblem(null);
        try {
            const result = await change();
            if (result.ok) signedIn(result.data);
            else setProblem(result.message);
        } catch {
            setProblem("That picture couldn't be read. Try another one.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="user-area" ref={root}>
            <button type="button" className="user-area__face" onClick={() => setOpen((o) => !o)} aria-haspopup="dialog" aria-expanded={open} aria-label={`${name}: your account`} title="Your account">
                <Medallion name={name} userId={user?.id} avatar={user?.avatar} />
            </button>
            {open && (
                <div className="user-panel" role="dialog" aria-label="Your account">
                    <div className="user-panel__head">
                        <Medallion name={name} userId={user?.id} avatar={user?.avatar} />
                        <div>
                            <b>{name}</b>
                            <small>{user ? user.email : "Playing as a guest"}</small>
                        </div>
                    </div>
                    {user ? (
                        <>
                            <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { const picked = e.target.files?.[0]; e.target.value = ""; if (picked) void save(async () => setAvatar(await shrinkPhoto(picked))); }} />
                            <button type="button" className="user-panel__row" disabled={busy} onClick={() => file.current?.click()}>{busy ? "Saving…" : user.avatar ? "Change photo" : "Add a photo"}</button>
                            {user.avatar && <button type="button" className="user-panel__row" disabled={busy} onClick={() => void save(removeAvatar)}>Remove photo</button>}
                            {problem && <p className="user-panel__note user-panel__note--bad" role="alert">{problem}</p>}
                            <p className="user-panel__note">Your photo is shown to your rival in a duo series.</p>
                        </>
                    ) : (
                        <Link href="/menu" className="user-panel__row" onClick={() => setOpen(false)}>Sign in to add a photo</Link>
                    )}
                    <label className="user-panel__row user-panel__switch">
                        <span>Yugi, the guide</span>
                        <input type="checkbox" role="switch" checked={isGuideVisible} onChange={(e) => setGuideVisible(e.target.checked)} />
                        <i aria-hidden="true" />
                    </label>
                    {user && <button type="button" className="user-panel__row" onClick={() => { setOpen(false); void signOut().then(() => router.push("/menu")); }}>Sign out</button>}
                </div>
            )}
        </div>
    );
}
