"use client";

import { useEffect, useRef, useState } from "react";
import { CardSet, fetchAllSets, fetchTournamentSets } from "@/lib/api";
import type { Opening } from "@/lib/repo/types";
import type { PrizeId } from "@/lib/rewards";
import { ownedCountsById } from "@/lib/collection";
import { useProgression } from "@/context/ProgressionContext";
import { usePackOpening } from "@/hooks/usePackOpening";
import PackStageView from "@/components/packs/PackStageView";
import OpeningSummary from "@/components/packs/OpeningSummary";
import RewardRite, { RiteNote } from "@/components/rewards/RewardRite";
import GuideSprite from "@/components/layout/GuideSprite";
import { pullLine } from "@/lib/guide/lines";
import { copiesAllowed } from "@ygo/shared";
import { useCopyLimits } from "@/hooks/useCopyLimits";
import { guide, seed } from "@/lib/guide/store";

interface PackRevealModalProps {
    /** A pity or tournament reward's packs, as the repository rolled them. */
    opening: Opening;
    onFlip: (flipped: number[]) => void;
    /** Adds the cards to the collection, then the modal closes. */
    onCollect: () => void | Promise<void>;
    onClose: () => void;
}

/**
 * The shared "open 3 packs" reward reveal, in the claiming chamber: the same pack
 * opener as /packs (a tear and a ring on phones, the duel table on wider
 * screens), then the haul with "Add to Collection". Closing keeps the opening, so
 * the rewards page resumes it. Yugi comes along inside it (the page's own Yugi is
 * under the chamber) and talks about the pulls as on /packs.
 */
export default function PackRevealModal({ opening, onFlip, onCollect, onClose }: PackRevealModalProps) {
    const { collection, currentSetIndex } = useProgression();
    const limits = useCopyLimits();
    /** Cards Yugi already talked about as they flipped, so the haul doesn't repeat him. */
    const saidOnFlip = useRef<Set<number>>(new Set());
    const [set, setSet] = useState<CardSet | null>(null);
    const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
    const pack = usePackOpening(onFlip);
    const [saving, setSaving] = useState(false);
    const collect = async () => {
        if (saving) return;
        setSaving(true);
        await onCollect();
        setSaving(false);
    };

    useEffect(() => {
        let cancelled = false;
        (async () => {
            const sets = [...(await fetchAllSets()), ...(await fetchTournamentSets())];
            const found = sets.find((s) => s.set_name === opening.setName) ?? null;
            if (cancelled) return;
            if (!found) return setStatus("error");
            setSet(found);
            pack.start(opening.packs, opening.flipped);
            setStatus("ready");
        })().catch(() => !cancelled && setStatus("error"));
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening
    }, [opening.id]);

    const prizeId: PrizeId = opening.source === "tournament" ? "tournament-packs" : "pity-packs";
    const owned = ownedCountsById(collection);

    // What he was saying about the altar under it waits; closed half-way, his talk about these cards goes.
    useEffect(() => {
        guide.cover();
        return () => {
            guide.dropCards();
            guide.uncover();
        };
    }, []);

    if (status !== "ready" || !set) {
        return (
            <RewardRite prizeId={prizeId} title={opening.setName} kicker="Opening your packs" onClose={onClose}>
                {status === "error" ? <RiteNote>Couldn&apos;t open your packs. Close this and try again.</RiteNote> : <RiteNote pulse>Preparing your packs…</RiteNote>}
            </RewardRite>
        );
    }

    if (pack.showSummary) {
        return (
            <RewardRite prizeId={prizeId} title={set.set_name} onClose={onClose} bare>
                <div className="rite__scroll custom-scrollbar">
                    <OpeningSummary
                        set={set}
                        cards={pack.allOpenedCards}
                        packCount={pack.packsToOpen.length}
                        ownedCount={(id) => owned.get(id) ?? 0}
                        onSave={collect}
                        saving={saving}
                        onBack={onClose}
                        saveLabel="Add to Collection"
                        backLabel="Not now"
                        stage={currentSetIndex}
                        alreadySaid={saidOnFlip.current}
                    />
                </div>
                <GuideSprite />
            </RewardRite>
        );
    }

    const current = pack.currentPack ?? [];
    // How many of each card the player had before it: the collection, the packs
    // already opened this time, and the cards before it in this pack.
    const ownedBefore = (index: number) => {
        const id = current[index]?.id;
        if (id === undefined) return 0;
        const earlier = [...pack.allOpenedCards, ...current.slice(0, index)].filter((c) => c.id === id).length;
        return (owned.get(id) ?? 0) + earlier;
    };
    return (
        <RewardRite prizeId={prizeId} title={set.set_name} onClose={onClose} bare>
            <PackStageView
                set={set}
                pack={current}
                packIndex={pack.currentPackIndex}
                packCount={pack.packsToOpen.length}
                flippedCards={pack.flippedCards}
                fullyOpened={pack.isPackFullyOpened}
                ownedBefore={ownedBefore}
                onFlip={(index) => {
                    pack.flip([index]);
                    const card = current[index];
                    if (!card) return;
                    const before = ownedBefore(index);
                    const line = pullLine({ id: card.id, name: card.name, rarity: card.pulled_rarity, isNew: before === 0, copies: before + 1, allowed: copiesAllowed(limits, card.id) }, currentSetIndex, seed());
                    if (!line) return;
                    saidOnFlip.current.add(card.id);
                    guide.soon(() => guide.say(line), 700, { card: true });
                }}
                // The pack leaves the table, and with it whatever he was saying about its cards.
                onNextPack={() => { guide.dropCards(); pack.handleNextPack(); }}
                onOpenAll={() => { guide.dropCards(); pack.handleOpenAll(); }}
                onBack={onClose}
                backLabel="Not now"
            />
            <GuideSprite />
        </RewardRite>
    );
}
