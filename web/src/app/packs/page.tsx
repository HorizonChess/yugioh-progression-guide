"use client";

import { useAuth } from "@/context/AuthContext";
import { alertRepoError, useProgression } from "@/context/ProgressionContext";
import { gameConfirm } from "@/components/ui/GameDialog";
import { fetchAllSets, fetchCardsByIds, fetchCardsInSet, Card, CardSet } from "@/lib/api";
import type { Opening } from "@/lib/repo/types";
import { useState, useEffect, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import GuideSprite from "@/components/layout/GuideSprite";
import { errataLine, pullLine, ruleLines } from "@/lib/guide/lines";
import { copiesAllowed } from "@ygo/shared";
import { useCopyLimits } from "@/hooks/useCopyLimits";
import { errataBetween, ruleChangeAt } from "@ygo/shared";
import { guide, seed } from "@/lib/guide/store";
import { useTour } from "@/lib/guide/useTour";
import StoreView from "@/components/packs/StoreView";
import PackStageView from "@/components/packs/PackStageView";
import { ownedCountsById } from "@/lib/collection";
import OpeningSummary from "@/components/packs/OpeningSummary";
import SetCardList from "@/components/packs/SetCardList";
import { usePackOpening } from "@/hooks/usePackOpening";
import { dropFlight, landFlight } from "@/lib/pack-flight";
import Loader from "@/components/ui/Loader";

/**
 * The PACKS screen (route: /packs). Four states:
 *  - store      (default): pack art + quantity selector — fits viewport, no scroll
 *  - opening    : the pack stage (tear + ring on phones, the duel table on
 *                 wider screens) — fits viewport, no scroll
 *  - summary    : all opened cards by rarity — scrolls normally (can be 100+ cards)
 *  - details    : the whole set's card list — scrolls normally
 *
 * The store + opening states render inside a fixed shell (filling the content
 * row below the persistent nav) so they never scroll; summary + details use a
 * scrollable shell. The reveal lifecycle lives in `usePackOpening`.
 */
function PacksPageContent() {
    const { currentSetIndex, series, rewards, repo, hasLoaded, openPacks, activeOpening, flip, saveOpening, reroll, collection } = useProgression();
    const limits = useCopyLimits();
    const { user } = useAuth();
    const tour = useTour();
    const router = useRouter();
    const searchParams = useSearchParams();

    const [currentSet, setCurrentSet] = useState<CardSet | null>(null);
    const [setCards, setSetCards] = useState<Card[]>([]);
    const [loading, setLoading] = useState(true);

    // How many packs to open: the run's own number, until another is picked (only guests can).
    const [pickedQuantity, setCustomQuantity] = useState<number | null>(null);
    const customQuantity = pickedQuantity ?? series?.rules.packsPerSet ?? 1;
    // `?list=1`: straight to the set's card list (a set Yugi named in a line).
    const [viewDetails, setViewDetails] = useState(() => searchParams.get("list") === "1");
    // The same when he's followed from this screen to another set's list (the page stays mounted).
    const listed = `${searchParams.get("set")}:${searchParams.get("list")}`;
    const [wasListed, setWasListed] = useState(listed);
    if (listed !== wasListed) {
        setWasListed(listed);
        if (searchParams.get("list") === "1") setViewDetails(true);
    }

    // Flips are sent in small batches so a reload resumes the reveal.
    const openingId = useRef<string | null>(null);
    const pendingFlips = useRef<number[]>([]);
    const flipTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const flushFlips = () => {
        clearTimeout(flipTimer.current);
        const batch = pendingFlips.current;
        pendingFlips.current = [];
        if (openingId.current && batch.length) return flip(openingId.current, batch).catch(() => undefined);
    };
    const pack = usePackOpening((flipped) => {
        pendingFlips.current.push(...flipped);
        clearTimeout(flipTimer.current);
        flipTimer.current = setTimeout(flushFlips, 600);
    });

    // Cards Yugi already talked about as they flipped, so the haul doesn't repeat them.
    const saidOnFlip = useRef<Set<number>>(new Set());

    const startReveal = (opening: Opening) => {
        openingId.current = opening.id;
        saidOnFlip.current = new Set();
        pack.start(opening.packs, opening.flipped);
    };

    // Any set can be viewed. Guests may open up to the current set; a server
    // series opens only its current set, except for admins.
    const setParam = Number.parseInt(searchParams.get("set") ?? "", 10);
    const targetSetIndex = Number.isNaN(setParam) ? currentSetIndex : setParam;
    const isAdmin = user?.role === "admin";
    const canOpen = repo.freePacks ? targetSetIndex <= currentSetIndex : targetSetIndex === currentSetIndex || isAdmin;
    const lockedMessage =
        targetSetIndex < currentSetIndex
            ? "Earlier sets come back only as reward packs (pity and tournament)."
            : "You must complete previous sets to unlock pack opening for this set.";
    const hasTicket = rewards.some((r) => r.prizeId === "redoer-ticket" && r.status === "available");

    useEffect(() => {
        if (!hasLoaded) return;
        // The store stays hidden until we know whether an opening is half done: showing it
        // first flashed the store's pack in the middle of the screen before the resume.
        // A newer load (the series arriving after sign-in, another set) makes this one stale.
        let live = true;
        setLoading(true);
        async function loadData() {
            try {
                const sets = await fetchAllSets();
                const set = sets[targetSetIndex];
                if (!live) return;
                if (set) {
                    setCurrentSet(set);
                    // Reaching a set where the duel rules change: Yugi says what's different.
                    const change = targetSetIndex === currentSetIndex ? ruleChangeAt(set.tcg_date, sets[targetSetIndex - 1]?.tcg_date) : null;
                    if (change) guide.soon(() => live && guide.sayAll(ruleLines(change, { run: series?.id })), 1200);
                    // Cards the player owns whose errata takes effect with this set (it doesn't hold up the page).
                    const owned = [...ownedCountsById(collection).keys()];
                    const prev = targetSetIndex === currentSetIndex ? sets[targetSetIndex - 1]?.tcg_date : null;
                    const errata = errataBetween(prev, set.tcg_date);
                    if (errata.length && owned.length) {
                        void fetchCardsByIds(owned).then((cards) => {
                            const ownedNames = new Set(cards.map((c) => c.name));
                            const line = errataLine(errata.map((v) => v.name).filter((n) => ownedNames.has(n)), series?.id);
                            if (line && live) guide.soon(() => live && guide.say(line), 1600);
                        }).catch(() => undefined);
                    }
                }
                const [cards, unsaved] = await Promise.all([set ? fetchCardsInSet(set.set_name) : null, activeOpening("set")]);
                if (!live) return;
                if (cards) setSetCards(cards);
                if (unsaved && unsaved.setName === set?.set_name) {
                    // Some cards are out: they spread from the middle as the campaign's flying pack melts away.
                    // (None yet: the flying pack lands as the one to tear.)
                    if (unsaved.flipped.length) dropFlight();
                    startReveal(unsaved);
                }
            } catch (e) {
                console.error("Error loading data:", e);
            }
            if (live) setLoading(false);
        }
        loadData();
        return () => {
            live = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per set
    }, [targetSetIndex, hasLoaded]);

    const handleOpen = async () => {
        try {
            startReveal(await openPacks({ setIndex: targetSetIndex, ...(repo.freePacks ? { quantity: customQuantity } : {}) }));
        } catch (error) {
            alertRepoError(error);
        }
    };

    // Putting the cards away takes the server a moment: the buttons say so, and a second press does nothing.
    const [saving, setSaving] = useState(false);
    const handleSaveAndContinue = async () => {
        if (!openingId.current || saving) return;
        setSaving(true);
        try {
            await flushFlips();
            await saveOpening(openingId.current);
            openingId.current = null;
            // The tour's first step is done; the binder is where this goes next anyway.
            tour.did("packs", { quiet: true });
            router.push("/collection");
        } catch (error) {
            setSaving(false);
            alertRepoError(error);
        }
    };

    /** Back to the store for more: what was just opened goes into the collection first. */
    const handleOpenMore = async () => {
        if (!openingId.current || saving) return;
        setSaving(true);
        try {
            await flushFlips();
            await saveOpening(openingId.current);
            openingId.current = null;
            tour.did("packs", { quiet: true });
            pack.reset();
        } catch (error) {
            alertRepoError(error);
        }
        setSaving(false);
    };

    const handleReroll = async () => {
        if (!openingId.current) return;
        const yes = await gameConfirm("The cards you opened will be lost.", { title: "Spend a Redoer Ticket to reroll these packs?", confirmLabel: "Reroll" });
        if (!yes || !openingId.current) return;
        try {
            startReveal(await reroll(openingId.current));
        } catch (error) {
            alertRepoError(error);
        }
    };

    const handleDiscardAndExit = async () => {
        if (!repo.freePacks) {
            void flushFlips();
            router.push("/timeline");
        } else if (await gameConfirm("All the cards you opened will be lost.", { title: "Leave these packs?", confirmLabel: "Discard", danger: true })) {
            router.push("/timeline");
        }
    };

    if (loading) {
        return (
            <div className="h-full flex items-center justify-center">
                <Loader label="Unpacking the set" />
            </div>
        );
    }

    if (!currentSet) {
        return (
            <div className="h-full flex flex-col items-center justify-center">
                <h1 className="text-2xl font-bold mb-4">No Active Set</h1>
                <button onClick={() => router.push("/")} className="text-primary hover:underline">
                    Return Home
                </button>
            </div>
        );
    }

    // --- The reveal + the store both fit the viewport (fixed shell, no scroll).
    if (pack.isOpening && !pack.showSummary) {
        const current = pack.currentPack ?? [];
        // How many of each card the player had before it: the collection, the packs
        // already opened this time, and the cards before it in this pack.
        const ownedBefore = (index: number) => {
            const id = current[index]?.id;
            if (id === undefined) return 0;
            const earlier = [...pack.allOpenedCards, ...current.slice(0, index)].filter((c) => c.id === id).length;
            return (ownedCountsById(collection).get(id) ?? 0) + earlier;
        };
        return (
            <div className="h-full overflow-hidden pb-1">
                <GuideSprite />
                <PackStageView
                    set={currentSet}
                    pack={current}
                    packIndex={pack.currentPackIndex}
                    packCount={pack.packsToOpen.length}
                    flippedCards={pack.flippedCards}
                    fullyOpened={pack.isPackFullyOpened}
                    ownedBefore={ownedBefore}
                    onFlip={(index) => {
                        pack.flip([index]);
                        // Yugi on the card that just turned face up, once it's settled.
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
                    onBack={handleDiscardAndExit}
                    landing={(pk) => landFlight(targetSetIndex, pk)}
                />
            </div>
        );
    }

    if (!pack.isOpening && !viewDetails) {
        return (
            <PacksShell fixed withSprite>
                <StoreView
                    set={currentSet}
                    setIndex={targetSetIndex}
                    cardCount={setCards.length}
                    isLocked={!canOpen}
                    lockedMessage={lockedMessage}
                    quantity={repo.freePacks ? customQuantity : series?.rules.packsPerSet ?? 0}
                    setQuantity={repo.freePacks ? setCustomQuantity : undefined}
                    onOpen={handleOpen}
                    onViewDetails={() => setViewDetails(true)}
                    onBack={() => router.push("/timeline")}
                />
            </PacksShell>
        );
    }

    // --- The haul and the card list can run to 100+ cards; they scroll normally.
    const owned = ownedCountsById(collection);
    const ownedCount = (id: number) => owned.get(id) ?? 0;
    return (
        <PacksShell withSprite={!pack.isOpening || pack.showSummary}>
            {viewDetails ? (
                <SetCardList set={currentSet} cards={setCards} ownedCount={ownedCount} onBack={() => setViewDetails(false)} stage={currentSetIndex} more={repo.freePacks && canOpen} />
            ) : (
                <OpeningSummary
                    set={currentSet}
                    cards={pack.allOpenedCards}
                    packCount={pack.packsToOpen.length}
                    ownedCount={ownedCount}
                    onSave={handleSaveAndContinue}
                    saving={saving}
                    onBack={handleDiscardAndExit}
                    onOpenMore={repo.freePacks ? handleOpenMore : undefined}
                    onReroll={hasTicket ? handleReroll : undefined}
                    stage={currentSetIndex}
                    opensOnce={!repo.freePacks}
                    alreadySaid={saidOnFlip.current}
                />
            )}
        </PacksShell>
    );
}

/**
 * Page shell: fills the content row below the persistent nav (which is hoisted
 * into the root layout — this page renders no bar of its own).
 *  - fixed   → content area is exactly the row height and clips overflow (store
 *              + opening states never scroll)
 *  - default → content area grows and scrolls inside the row (summary + details)
 */
function PacksShell({
    children,
    fixed = false,
    withSprite = false,
}: {
    children: React.ReactNode;
    fixed?: boolean;
    withSprite?: boolean;
}) {
    // Fills the layout's content row. `fixed` chooses the content behavior: a
    // row-locked centered board for pack-opening, vs a scrollable padded page
    // for summary/details.
    return (
        <div className="h-full overflow-hidden grid grid-rows-[1fr]">
            {withSprite && <GuideSprite />}
            {fixed ? (
                // Pack-opening board: row-locked, centered, never scrolls.
                <div className="min-h-0 min-w-0 flex items-center justify-center p-4">{children}</div>
            ) : (
                // Summary / details: a potentially long card list — scroll INSIDE
                // this row (retro scrollbar under the nav), not the document.
                <div className="min-h-0 overflow-y-auto custom-scrollbar">{children}</div>
            )}
        </div>
    );
}

export default function Packs() {
    return (
        <Suspense
            fallback={
                <div className="h-full flex items-center justify-center">
                    <Loader />
                </div>
            }
        >
            <PacksPageContent />
        </Suspense>
    );
}
