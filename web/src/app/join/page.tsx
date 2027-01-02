"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useNotifications } from "@/context/NotificationsContext";
import { useProgression } from "@/context/ProgressionContext";
import { acceptInvite, declineInvite, listInvites, PENDING_JOIN_KEY, previewInvite, type Invite } from "@/lib/duo-client";
import { RepoError } from "@/lib/repo/types";
import Loader from "@/components/ui/Loader";
import "@/components/ui/game-dialog.css";

type Target = { code: string } | { inviteId: string };

/**
 * Joining a duo series (route: /join): from a shared link (?code=) or an
 * invite by name (?invite=). Signed out, it keeps the link and sends the
 * player to sign in first; the menu brings them back here.
 */
export default function JoinPage() {
    const { user, loading } = useAuth();
    const { refresh, loadSeries } = useProgression();
    const { refreshInvites } = useNotifications();
    const router = useRouter();
    const [target, setTarget] = useState<Target | null>(null);
    const [invite, setInvite] = useState<Invite | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (loading) return;
        const params = new URLSearchParams(window.location.search);
        const code = params.get("code");
        const inviteId = params.get("invite");
        const found: Target | null = code ? { code } : inviteId ? { inviteId } : null;
        const show = async (): Promise<Invite> => {
            if (!found) throw new RepoError("This link is missing its invitation.");
            if ("code" in found) return previewInvite(found.code);
            const match = user ? (await listInvites()).find((i) => i.id === found.inviteId) : undefined;
            if (!match) throw new RepoError("This invitation is no longer open");
            return match;
        };
        let cancelled = false;
        show().then(
            (shown) => {
                if (cancelled) return;
                setTarget(found);
                setInvite(shown);
            },
            (error: unknown) => {
                if (!cancelled) setProblem(error instanceof RepoError ? error.message : "Couldn't load this invitation.");
            },
        );
        return () => {
            cancelled = true;
        };
    }, [loading, user]);

    const accept = async () => {
        if (!target) return;
        setBusy(true);
        try {
            const seriesId = await acceptInvite(target);
            await Promise.all([refresh(), refreshInvites()]);
            await loadSeries(seriesId);
            router.push("/timeline");
        } catch (error) {
            setProblem(error instanceof RepoError ? error.message : "Couldn't join. Try again.");
            setBusy(false);
        }
    };

    const decline = async () => {
        if (!target || !("inviteId" in target)) return;
        setBusy(true);
        await declineInvite(target.inviteId).catch(() => undefined);
        await refreshInvites();
        router.push("/menu");
    };

    const signInFirst = () => {
        try {
            if (target && "code" in target) sessionStorage.setItem(PENDING_JOIN_KEY, target.code);
        } catch {
            // Storage blocked: they'll need to open the link again after signing in.
        }
        router.push("/?invite");
    };

    return (
        <div className="join">
            <div className="gd__tablet">
                <span className="gd__eye" aria-hidden="true" />
                <h1 className="gd__title">Duo series invitation</h1>
                {problem ? (
                    <p role="status" className="gd__message">{problem}</p>
                ) : !invite ? (
                    <Loader small />
                ) : (
                    <>
                        <div className="gd__message">
                            <p><b>{invite.from}</b> challenges you to <b>“{invite.series.name}”</b>.</p>
                            <p>{invite.series.underwayAt ? `Already at ${invite.series.underwayAt}` : `Starts at ${invite.series.startSetName ?? "the first set"}`}, with {invite.series.rules.packsPerSet} packs per set.</p>
                            {(invite.series.rules.startSetIndex > 0 || invite.series.underwayAt) && (
                                <p className="join__note">{invite.series.underwayAt ? "You'd take the place of a duelist who left" : "This series skips the early sets"}: you can import your collection once, from the Collection page.</p>
                            )}
                        </div>
                        <div className="gd__buttons">
                            {user && target && "inviteId" in target && (
                                <button type="button" onClick={decline} disabled={busy} className="gd__btn gd__btn--quiet">
                                    <span className="gd__btn-words">Decline</span>
                                </button>
                            )}
                            <button type="button" onClick={user ? accept : signInFirst} disabled={busy} className="gd__btn">
                                <span className="gd__btn-words">{user ? "Accept the Duel" : "Sign in to accept"}</span>
                            </button>
                        </div>
                    </>
                )}
                <Link href="/menu" className="slots__quiet join__back">Back to the menu</Link>
            </div>
        </div>
    );
}
