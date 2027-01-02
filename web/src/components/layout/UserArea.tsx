"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { alertRepoError, useProgression } from "@/context/ProgressionContext";
import { deleteAccount, downloadMyData, removeAvatar, setAvatar } from "@/lib/auth-client";
import { shrinkPhoto } from "@/lib/avatar";
import { eraseGuestData } from "@/lib/guest-saves";
import Medallion from "@/components/ui/Medallion";
import { gameAlert, gameAsk, gameConfirm } from "@/components/ui/GameDialog";

/**
 * The duelist's own corner of the bar: their medallion (photo or initial), which opens a panel
 * under it: who they are, their photo (accounts only: a rival sees it), the guide's switch, the
 * way out, and (quietly, at the foot) their say over what's kept: a copy of it, and deleting it.
 * Closes on a tap outside or Escape.
 */
export default function UserArea() {
    const { user, signedIn, signOut } = useAuth();
    const { isGuideVisible, setGuideVisible, seriesList, deleteSeries } = useProgression();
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

    const download = async () => {
        setBusy(true);
        setProblem(null);
        const result = await downloadMyData();
        if (!result.ok) setProblem(result.message);
        setBusy(false);
    };

    /**
     * Deleting the account: the tablet says what goes and asks for the proof (the password; a
     * Google-only account types its duelist name). A wrong answer asks again; done, it's the title screen.
     */
    const deleteMine = async () => {
        if (!user) return;
        setOpen(false);
        const byPassword = user.hasPassword;
        let wrong: string | null = null;
        for (;;) {
            let typed = "";
            const yes = await gameAsk<boolean>({
                title: "Delete your account?",
                tone: "danger",
                message: (
                    <>
                        <p>This is permanent. Your account, photo, runs, cards, decks and rewards are removed and can&apos;t be brought back. Finished duels are kept without your name, to train the computer opponents.</p>
                        <p>A duo run stays with your rival, paused, without your cards or your name.</p>
                        <label className="gd__field">
                            <span>{byPassword ? "Your password, to confirm" : `Type your duelist name (${user.duelistName}) to confirm`}</span>
                            <input type={byPassword ? "password" : "text"} autoComplete={byPassword ? "current-password" : "off"} onChange={(e) => { typed = e.target.value; }} />
                        </label>
                        {wrong && <p className="gd__wrong" role="alert">{wrong}</p>}
                    </>
                ),
                buttons: [
                    { label: "Keep my account", value: false, kind: "quiet" },
                    { label: "Delete for good", value: true },
                ],
                dismissValue: false,
                focusField: true,
            });
            if (!yes) return;
            if (!typed) {
                wrong = byPassword ? "Type your password to confirm." : "Type your duelist name to confirm.";
                continue;
            }
            const result = await deleteAccount(byPassword ? { password: typed } : { duelistName: typed });
            if (result.ok) break;
            wrong = result.message;
        }
        try {
            // (Which run was open, remembered per account: lib/repo/remote.ts.)
            localStorage.removeItem(`activeSeriesId:${user.id}`);
        } catch {
            // Storage blocked: nothing was kept there.
        }
        // The session is already gone; this forgets the account here too.
        await signOut();
        router.push("/");
        void gameAlert("Your account and everything in it have been deleted.", { title: "Account deleted" });
    };

    /** A guest's runs live only in this browser: each is deleted as the run list would, then what's kept beside them. */
    const eraseGuest = async () => {
        setOpen(false);
        const yes = await gameConfirm("This erases every guest run on this device, with its cards and decks, and your record against the bots. It can't be brought back.", { title: "Erase guest data?", confirmLabel: "Erase", danger: true });
        if (!yes) return;
        try {
            for (const run of seriesList) await deleteSeries(run.id);
            eraseGuestData();
            router.push("/menu");
        } catch (error) {
            alertRepoError(error);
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
                            <p className="user-panel__note">Your rival sees your photo.</p>
                        </>
                    ) : (
                        <Link href="/menu" className="user-panel__row" onClick={() => setOpen(false)}>Sign in to add a photo</Link>
                    )}
                    <label className="user-panel__row user-panel__switch">
                        <span>Yugi, the guide</span>
                        <input type="checkbox" role="switch" checked={isGuideVisible} onChange={(e) => setGuideVisible(e.target.checked)} />
                        <i aria-hidden="true" />
                    </label>
                    {user?.role === "admin" && <Link href="/reports" className="user-panel__row" onClick={() => setOpen(false)}>Bug reports</Link>}
                    {user && <button type="button" className="user-panel__row" onClick={() => { setOpen(false); void signOut().then(() => router.push("/menu")); }}>Sign out</button>}
                    <div className="user-panel__data">
                        {user ? (
                            <>
                                <button type="button" disabled={busy} onClick={() => void download()}>Download my data</button>
                                <button type="button" disabled={busy} onClick={() => void deleteMine()}>Delete my account</button>
                            </>
                        ) : (
                            <button type="button" onClick={() => void eraseGuest()}>Erase guest data</button>
                        )}
                        <Link href="/privacy" onClick={() => setOpen(false)}>Privacy</Link>
                    </div>
                </div>
            )}
        </div>
    );
}
