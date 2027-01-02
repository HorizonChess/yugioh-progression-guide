"use client";

import { tourOnRoad, useReplays } from "@/lib/guide/welcome";
import { useTour } from "@/lib/guide/useTour";
import { guide } from "@/lib/guide/store";
import { shadowRoadLine } from "@/lib/guide/shadow";
import { useProgression } from "@/context/ProgressionContext";
import { fetchAllSets, CardSet } from "@/lib/api";
import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import GuideSprite from "@/components/layout/GuideSprite";
import CartoucheButton from "@/components/ui/CartoucheButton";
import TimelineRoad from "@/components/timeline/TimelineRoad";
import { useIsPhone } from "@/lib/useIsPhone";
import { launchFlight } from "@/lib/pack-flight";
import TimelineControls from "@/components/timeline/TimelineControls";
import TimelineNode from "@/components/timeline/TimelineNode";
import StatsPanel from "@/components/timeline/StatsPanel";
import Loader from "@/components/ui/Loader";

/**
 * The progression TIMELINE (route: /timeline). A horizontal carousel of booster
 * packs as milestones, a top "Prepare Your Deck" CTA, and a bottom HUD of
 * actions + the wins/losses scoreboard.
 *
 * On phones it's the Road instead: the packs climb a vertical path and the
 * actions sit in a dock (the scoreboard hangs from the phone top bar).
 *
 * Layout is a full-height CSS grid (timeline / HUD; the nav is hoisted to the
 * root layout above this page). Element sizes are vh/clamp-driven so the whole
 * page fits most screen heights without a page scrollbar; only the carousel
 * scrolls horizontally. A screen too short for it all (a phone turned sideways)
 * scrolls the page up and down.
 */
export default function Timeline() {
    const { currentSetIndex, matchHistory, hasLoaded, series, collection } = useProgression();
    const [sets, setSets] = useState<CardSet[]>([]);
    const [loading, setLoading] = useState(true);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const isPhone = useIsPhone();
    // A solo run without a rival has nobody to duel here: its matches are only recorded.
    const playLabel = series?.mode === "duo" || series?.rival ? "Play" : "Record";

    const wins = matchHistory.filter((m) => m.winner === "player").length;
    const losses = matchHistory.filter((m) => m.winner === "opponent").length;

    useEffect(() => {
        async function loadSets() {
            const data = await fetchAllSets();
            setSets(data);
            setLoading(false);
        }
        loadSets();
    }, []);

    // Auto-scroll to the current set on load
    useEffect(() => {
        const rail = scrollContainerRef.current;
        if (!loading && !isPhone && rail) {
            const currentElement = document.getElementById(`set-${currentSetIndex}`);
            if (currentElement) {
                // Along the rail only: scrollIntoView would also scroll the page down on a short
                // screen, taking "Prepare Your Deck" up under the top bar.
                const r = rail.getBoundingClientRect(), e = currentElement.getBoundingClientRect();
                rail.scrollTo({ left: rail.scrollLeft + e.left - r.left - (r.width - e.width) / 2, behavior: "smooth" });
            }
        }
    }, [loading, currentSetIndex, isPhone]);

    // Drag the rail with the mouse (touch already pans natively). A drag past a few px
    // swallows the click that would follow, so letting go over a pack doesn't open it.
    const drag = useRef({ x: 0, left: 0, active: false, moved: false });
    const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.pointerType !== "mouse" || e.button !== 0) return;
        drag.current = { x: e.clientX, left: e.currentTarget.scrollLeft, active: true, moved: false };
    };
    const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        const d = drag.current;
        if (!d.active) return;
        if (!d.moved && Math.abs(e.clientX - d.x) < 5) return;
        if (!d.moved) e.currentTarget.setPointerCapture(e.pointerId);
        d.moved = true;
        e.currentTarget.scrollLeft = d.left - (e.clientX - d.x);
    };
    const endDrag = () => { drag.current.active = false; };

    const scroll = (direction: "left" | "right") => {
        if (scrollContainerRef.current) {
            const scrollAmount = 400;
            scrollContainerRef.current.scrollBy({
                left: direction === "left" ? -scrollAmount : scrollAmount,
                behavior: "smooth",
            });
        }
    };

    // Yugi's tour, from a fresh run's road: the intro, then the way to the packs. Back here
    // mid-tour, he points to the step the player is on (lib/guide/welcome.ts).
    const { run, who } = useTour();
    const replays = useReplays();
    const fresh = !!series && matchHistory.length === 0 && Object.keys(collection).length === 0 && currentSetIndex === series.rules.startSetIndex;
    const setName = sets[currentSetIndex]?.set_name;
    const shadowRival = series?.rival?.shadow ? series.rival.duelist : null, played = matchHistory.length;
    const roadReady = hasLoaded && !loading && !!series && sets.length > 0;
    useEffect(() => {
        if (!roadReady || !run) return;
        // (Nothing of the tour to say: in a shadow match, perhaps a hunch about the rival.)
        const t = setTimeout(() => void (tourOnRoad(run, { ...who, set: setName }, fresh) || (shadowRival && guide.say(shadowRoadLine(shadowRival, played, run)))), 900);
        return () => clearTimeout(t);
    }, [roadReady, run, who, setName, fresh, replays, shadowRival, played]);

    if (!hasLoaded || loading) {
        return (
            <div className="h-full w-full flex items-center justify-center bg-black text-white">
                <Loader label="Laying out the road" />
            </div>
        );
    }

    const matchFor = (set: CardSet) => matchHistory.find((m) => m.packName === set.set_name);

    if (isPhone) {
        return (
            <main className="h-full w-full overflow-hidden text-white grid grid-rows-[minmax(0,1fr)_auto]">
                <TimelineRoad sets={sets} currentSetIndex={currentSetIndex} matchFor={matchFor} shadow={!!series?.rival?.shadow} />
                <nav className="road-dock" aria-label="Stage actions">
                    <CartoucheButton href={`/packs?set=${currentSetIndex}`} onClick={() => launchFlight(currentSetIndex)}>Open Packs</CartoucheButton>
                    <CartoucheButton href="/record-match">{playLabel}</CartoucheButton>
                    <div className="road-dock__small">
                        <Link href="/deck-builder">Prepare deck</Link>
                    </div>
                </nav>
                <GuideSprite />
            </main>
        );
    }

    return (
        <main className="h-full w-full overflow-x-hidden overflow-y-auto text-white font-sans selection:bg-primary selection:text-black grid grid-rows-[1fr_auto] grid-cols-[minmax(0,1fr)]">
            {/* Row 1: Timeline region — fills the 1fr row. min-w-0 stops the wide
                carousel from expanding the grid. (The nav is hoisted to the root
                layout above this page.) It never gets shorter than what's in it:
                squeezed on a short screen (a phone turned sideways), the centred
                column spilled out above, under the top bar, and below, over the
                buttons. There the page scrolls instead. */}
            <section className="relative flex flex-col items-center justify-center gap-[clamp(0.75rem,3vh,2rem)] py-[clamp(0.5rem,2vh,1.5rem)] min-w-0">
                {/* (in front of the fire over a shadow match's pack) */}
                <div className="relative z-20">
                    <CartoucheButton href="/deck-builder" className="timeline-lead">
                        Prepare Your Deck
                    </CartoucheButton>
                </div>

                <div className="w-full min-w-0 relative">
                    <TimelineControls onScroll={scroll} />

                    {/* Horizontal scroll rail (px-[50vw] centers any tile; bottom
                        padding reserves room for the absolute captions) */}
                    <div
                        ref={scrollContainerRef}
                        className="timeline-carousel"
                        onPointerDown={onPointerDown}
                        onPointerMove={onPointerMove}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                        onDragStart={(e) => e.preventDefault()}
                        onClickCapture={(e) => {
                            if (drag.current.moved) { e.preventDefault(); e.stopPropagation(); drag.current.moved = false; }
                        }}
                    >
                        {sets.map((set, idx) => (
                            <TimelineNode
                                shadow={!!series?.rival?.shadow}
                                key={`${set.set_code}-${idx}`}
                                set={set}
                                index={idx}
                                current={idx === currentSetIndex}
                                reached={idx <= currentSetIndex}
                                match={matchFor(set)}
                                showConnector={idx > 0}
                            />
                        ))}
                    </div>
                </div>
            </section>

            {/* Row 2: Bottom HUD — actions and scoreboard. All vh-driven so it
                compresses on short screens. */}
            <footer className="relative flex flex-col items-center gap-[clamp(0.5rem,2vh,1.5rem)] px-6 pb-[clamp(0.5rem,2vh,1.5rem)]">
                <div className="flex flex-wrap justify-center gap-[clamp(1rem,2vw,1.5rem)]">
                    <CartoucheButton href={`/packs?set=${currentSetIndex}`} onClick={() => launchFlight(currentSetIndex)} className="w-[clamp(11rem,min(16vw,24vh),15rem)]">
                        Open Packs
                    </CartoucheButton>
                    <CartoucheButton href="/record-match" className="w-[clamp(11rem,min(16vw,24vh),15rem)]">
                        {playLabel}
                    </CartoucheButton>
                </div>

                <div className="w-full flex flex-col lg:flex-row items-center lg:justify-center gap-[clamp(0.5rem,2vh,1.5rem)] relative">
                    <StatsPanel wins={wins} losses={losses} />

                </div>
            </footer>

            {/* Floating character sprite (overlay, not in layout flow) */}
            <GuideSprite />
        </main>
    );
}
