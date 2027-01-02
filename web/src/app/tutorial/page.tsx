"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ENGINE_DATA_ID } from "@ygo/duel/engine-id";
import { tutorialSetup } from "@ygo/duel/tutorial";
import DuelScreen from "@/components/duel/DuelScreen";
import { duelSound } from "@/components/duel/sfx";
import type { LocalGame } from "@/components/duel/useDuel";
import DeckLesson from "@/components/tutorial/DeckLesson";
import { useProgression } from "@/context/ProgressionContext";
import { cueDuel } from "@/lib/music";
import { setRulesAsked } from "@/lib/tutorial/asked";
import "@/components/duel/duel-field.css";
import "@/components/tutorial/tutorial.css";

/**
 * Learn to play (route: /tutorial): what the game is, a duel against Joey where Yugi says what to do and why, then building a deck. Offered before a
 * player's first run, and in Options. The duel runs on this device alone: no account, no server.
 */
export default function TutorialPage() {
    const router = useRouter();
    const { seriesList } = useProgression();
    const [part, setPart] = useState<"before" | "duel" | "after">("before");
    const dueling = part === "duel";
    const game = useMemo<LocalGame>(() => ({ taught: true, device: { setup: tutorialSetup("You"), answers: [], engine: ENGINE_DATA_ID, learned: {}, team: 0, over: false } }), []);

    useEffect(() => {
        if (!dueling) return;
        duelSound(true);
        cueDuel("joey", false);
        return () => {
            duelSound(false);
            cueDuel(null);
        };
    }, [dueling]);

    // However it's left, it isn't offered again by itself; a player with no run yet goes on to start one.
    const leave = (done: boolean) => {
        setRulesAsked();
        router.push(done && !seriesList.length ? "/menu/?start" : "/menu");
    };
    if (part !== "duel") return <DeckLesson key={part} part={part} onDone={() => (part === "before" ? setPart("duel") : leave(true))} onLeave={() => leave(false)} />;
    return <DuelScreen duelId="tutorial" local={game} onLeave={(result) => (result === "win" ? (setRulesAsked(), setPart("after")) : leave(false))} />;
}
