"use client";

import { rivalOf } from "@/lib/rival";
import MenuHead from "@/components/menu/MenuHead";
import { alertRepoError, useProgression } from "@/context/ProgressionContext";
import { useAuth } from "@/context/AuthContext";
import { useNotifications } from "@/context/NotificationsContext";
import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { fetchAllSets, CardSet } from "@/lib/api";
import { inviteLink, inviteRival } from "@/lib/duo-client";
import type { SeriesSummary } from "@/lib/repo/types";
import GuestSavesImport from "./GuestSavesImport";
import { gameConfirm } from "@/components/ui/GameDialog";

/** "today", "3 days ago", then the date. */
function lastPlayed(at: number, now: number) {
    const days = Math.floor((now - at) / 86_400_000);
    return days <= 0 ? "today" : days === 1 ? "yesterday" : days < 30 ? `${days} days ago` : new Date(at).toLocaleDateString();
}

/**
 * The player's runs, from the menu: each a card with its current set's pack, its stage,
 * who it's against, the record so far and when it was last played. A tap goes onto its
 * road. The run in play is marked; deleting (or leaving a duo run) and the invite link
 * sit behind its ⋯. New Game opens the setup (`onNew`).
 */
export default function SaveSlotList({ onNew }: { onNew: () => void }) {
    const { seriesList: saves, activeSeriesId, loadSeries, deleteSeries, repo } = useProgression();
    const userId = useAuth().user?.id;
    const { invites } = useNotifications();
    const router = useRouter();
    /** A fresh invite link to show, with which run it's for. */
    const [shared, setShared] = useState<{ seriesId: string; link: string } | null>(null);
    /** The run whose ⋯ is open. */
    const [managing, setManaging] = useState<string | null>(null);
    const [sets, setSets] = useState<CardSet[]>([]);
    const [now] = useState(() => Date.now());
    const remote = repo.kind === "remote";

    useEffect(() => {
        void fetchAllSets().then(setSets);
    }, []);

    const shareLink = async (seriesId: string) => {
        try {
            const { code } = await inviteRival(seriesId);
            const link = inviteLink(code!);
            setShared({ seriesId, link });
            await navigator.clipboard?.writeText(link).catch(() => undefined);
        } catch (error) {
            alertRepoError(error);
        }
    };

    const handleLoad = async (id: string) => {
        await loadSeries(id).catch(alertRepoError);
        router.push("/timeline");
    };

    const isShared = (save: SeriesSummary) => save.mode === "duo" && save.members.length > 1;
    const handleDelete = (save: SeriesSummary) => {
        const duo = isShared(save);
        const question = duo
            ? "Your cards in it are lost, and the run pauses for your rival."
            : `"${save.name}" and every card in it will be gone for good.`;
        void gameConfirm(question, { title: duo ? "Leave this duo run?" : "Delete this run?", confirmLabel: duo ? "Leave" : "Delete", danger: true })
            .then((yes) => { if (yes) deleteSeries(save.id).catch(alertRepoError); });
    };

    /** Who a run is against, from this player's side. */
    const versus = (save: SeriesSummary) => {
        if (save.mode !== "duo") return save.rival ? `${save.rival.shadow ? "Shadow match" : "Solo"} vs ${rivalOf(save, userId)?.name}` : "Solo";
        if (save.status === "awaiting_rival") return "Duo · waiting for a rival";
        if (save.status === "paused") return "Duo · paused, your rival left";
        return `Duo vs ${rivalOf(save, userId)?.name ?? "?"}`;
    };

    return (
        <div className="slots">
            <MenuHead action={
                <button type="button" data-guide="new-game" className="slots__new" onClick={onNew}>
                    + New Game
                </button>
            }>Load Game</MenuHead>

            {remote && <GuestSavesImport />}

            {invites.map((invite) => (
                <Link key={invite.id} href={`/join/?invite=${invite.id}`} className="slots__note slots__note--invite">
                    <b>{invite.from}</b> invites you to “{invite.series.name}” <span>View ›</span>
                </Link>
            ))}

            {shared && (
                <div role="status" className="slots__note">
                    <p>Send your rival this invite link (copied):</p>
                    <input readOnly value={shared.link} onFocus={(e) => e.target.select()} aria-label="Invite link" className="slots__field" />
                    <button type="button" onClick={() => setShared(null)} className="slots__quiet">Done</button>
                </div>
            )}

            <div className="slots__list custom-scrollbar">
                {saves.length === 0 && <p className="slots__empty">No runs yet. Start a new game!</p>}

                {saves.map((save) => {
                    const set = sets[save.currentSetIndex];
                    const setName = save.currentSetName ?? set?.set_name ?? "Finished";
                    const { wins, losses } = save.record;
                    const open = managing === save.id;
                    return (
                        <div key={save.id} className={`run ${save.id === activeSeriesId ? "run--current" : ""}`}>
                            <button type="button" onClick={() => void handleLoad(save.id)} className="run__open" aria-label={`${save.name}: ${setName}`}>
                                <span className="run__art" aria-hidden="true">
                                    {set?.set_image ? <img src={set.set_image} alt="" loading="lazy" /> : <i />}
                                </span>
                                <span className="run__words">
                                    <b>{save.name}{save.id === activeSeriesId && <em>Current</em>}</b>
                                    <span className="run__set">Stage {save.currentSetIndex + 1} · {setName}</span>
                                    <span className="run__meta">
                                        <span className={save.rival?.shadow ? "run__shadow" : undefined}>{versus(save)}</span>
                                        <span className="run__record"><i className="text-win">{wins}W</i> <i className="text-loss">{losses}L</i></span>
                                        <span>Played {lastPlayed(save.lastPlayed, now)}</span>
                                    </span>
                                    {sets.length > 0 && (
                                        <span className="run__bar" aria-hidden="true"><i style={{ width: `${Math.min(100, ((save.currentSetIndex + 1) / sets.length) * 100)}%` }} /></span>
                                    )}
                                </span>
                            </button>
                            <button type="button" className="run__more" aria-expanded={open} aria-label={`Manage ${save.name}`} onClick={() => setManaging(open ? null : save.id)}>⋯</button>
                            {open && (
                                <div className="run__manage">
                                    {save.status === "awaiting_rival" && save.ownerId === userId && (
                                        <button type="button" onClick={() => void shareLink(save.id)} className="slots__quiet">Copy invite link</button>
                                    )}
                                    <button type="button" onClick={() => handleDelete(save)} className="slots__quiet run__delete" aria-label={isShared(save) ? `Leave ${save.name}` : `Delete ${save.name}`}>
                                        {isShared(save) ? "Leave run" : "Delete run"}
                                    </button>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
