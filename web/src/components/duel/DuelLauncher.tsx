"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ruleEraFor, type Duelist } from "@ygo/shared";
import type { SavedDeck } from "@/lib/storage";
import { acceptDuel, declineDuel, duelPath, openDuels, startDuel, type DuelSummary } from "@/lib/duel-client";
import { alertRepoError } from "@/context/ProgressionContext";
import { latestDeck, markDeckUsed } from "@/lib/deck-choice";
import { faceStyle } from "./duelist-face";
import { SwordsGlyph } from "./DuelGlyphs";
import { CARD_BACK } from "./parts";
import Medallion from "@/components/ui/Medallion";
import { useAuth } from "@/context/AuthContext";
import type { Member } from "@/lib/repo/types";
import { asset } from "@/lib/utils";
import Dropdown from "@/components/ui/Dropdown";
import "./duel-launcher.css";

/** The versus plate's rendered art (tools/blender/render_versus.py), handed to the stylesheet as custom properties. */
const ART = Object.fromEntries(
    ["plate", "rim-gold", "rim-red", "face-gold", "face-red", "gem-empty", "gem-gold", "gem-red"].map((n) => [`--vs-${n}`, `url('${asset(`/ui/versus/${n}.webp`)}')`]),
) as React.CSSProperties;

/** A name with a long word is set smaller, so the word stays whole instead of breaking off its last letter. */
const fit = (name: string) => ({ "--fit": Math.max(0.62, Math.min(1, 9.5 / Math.max(...name.split(/\s+/).map((w) => w.length)))) }) as React.CSSProperties;

/**
 * Playing the run's duel here: challenge the rival, answer the rival's challenge, or go back to the
 * match in progress. A bot rival (`duelist`) has nothing to accept: the match starts at once. (Practice against the bots is the
 * Bots Arena's.)
 */
export default function DuelLauncher({ seriesId, you, rival, rivalFace, duelist, decks, setDate, onBack, onOpenChange }: {
    seriesId: string;
    /** The two duelists' names. */
    you: string;
    rival: string;
    /** The rival as a member of the series (for their photo). */
    rivalFace?: Member;
    /** A solo run's bot rival. */
    duelist?: Duelist;
    decks: SavedDeck[];
    /** The current set's release date: the rules the duel is played under. */
    setDate?: string;
    onBack: () => void;
    /** Tells the page whether a duel is waiting on this player (so it can open here first). */
    onOpenChange?: (waitingOnMe: boolean) => void;
}) {
    const router = useRouter();
    const { user } = useAuth();
    const legal = decks.filter((d) => d.mainDeck.length >= 40 && d.mainDeck.length <= 60);
    const [deckId, setDeckId] = useState("");
    // The deck saved or used last, once the decks are in.
    const offered = latestDeck(legal)?.id ?? "";
    useEffect(() => setDeckId((d) => (legal.some((x) => x.id === d) ? d : offered)), [offered]); // eslint-disable-line react-hooks/exhaustive-deps -- `legal` follows `decks`
    const [open, setOpen] = useState<DuelSummary[] | null>(null);
    const [busy, setBusy] = useState(false);
    const era = ruleEraFor(setDate);
    const bot = !!duelist;

    const load = useCallback(async () => {
        try {
            setOpen((await openDuels(seriesId)).filter((d) => (bot ? d.run : d.kind === "rival")));
        } catch {
            setOpen([]);
        }
    }, [seriesId, bot]);
    useEffect(() => {
        // The first load, then a slow poll for the rival.
        void load();
        if (bot) return;
        const t = setInterval(load, 10_000);
        return () => clearInterval(t);
    }, [load, bot]);

    const challenge = open?.[0];
    const mineWaiting = challenge?.status === "waiting" && challenge.challenger !== rival;
    const theirs = challenge?.status === "waiting" && challenge.challenger === rival;
    useEffect(() => onOpenChange?.(!!theirs), [theirs, onOpenChange]);
    const on = challenge?.status === "active" || challenge?.status === "pregame";
    // The deck you brought to the open duel, by the name it has now (nothing, if it was deleted since).
    const brought = decks.find((d) => d.id === challenge?.deckId)?.name;
    // A match's score, yours first (`wins` follows `players`).
    const me = challenge?.players.findIndex((p) => p.name !== rival) ?? -1;
    const match = challenge?.match;

    const run = async (task: () => Promise<unknown>) => {
        if (busy) return;
        setBusy(true);
        try {
            await task();
        } catch (error) {
            alertRepoError(error);
        } finally {
            setBusy(false);
            void load();
        }
    };
    const go = (d: DuelSummary) => router.push(duelPath(d.id));

    // Your deck's place on the plate: the one you brought to the open duel, or the choice of one for the next.
    const starting = bot && busy;
    const choosing = !!open && (!challenge || !!theirs);
    const yourDeck = choosing ? (
        legal.length ? (
            <Dropdown label="Your deck" value={deckId} onChange={setDeckId} options={legal.map((d) => ({ value: d.id, label: d.name, hint: `${d.mainDeck.length} cards` }))} />
        ) : <span>No deck yet</span>
    ) : <span>{brought ?? "Your deck"}</span>;
    // The match's games as sockets: yours fill gold from the left, the rival's red from the right.
    const games = match?.games ?? 3;
    const mine = on && match && me >= 0 ? (match.wins[me] ?? 0) : 0, rivals = on && match && me >= 0 ? (match.wins[1 - me] ?? 0) : 0;
    const said = open === null ? "Looking for open duels…"
        : on ? `${games > 1 ? `Game ${match?.game ?? 1} of ${games}` : "Your duel"} ${challenge.status === "pregame" ? "is about to start" : "is on"}.`
        : theirs ? `${rival} challenges you to a duel on ${challenge.setName}!`
        : mineWaiting ? `Waiting for ${rival} to accept your challenge…`
        : !legal.length ? "Build a deck of 40 to 60 cards in the deck builder first."
        : starting ? `${rival} is opening packs and building a deck…` : "Best of 3 · counts for the run";

    return (
        <div className="dl" style={ART}>
            {/* The versus plate: the two duelists face to face, the match's games between them, each one's deck under their name (the rival's stays face-down). */}
            <div className="vs" role="group" aria-label={`${you} against ${rival}${on && games > 1 ? `: ${mine} to ${rivals}` : ""}`}>
                <div className="vs-side">
                    <Medallion name={you} userId={user?.id} avatar={user?.avatar} />
                    <b className="vs-name" style={fit(you)}>{you}</b>
                    <div className="vs-deck"><img src={CARD_BACK} alt="" />{yourDeck}</div>
                </div>
                <div className="vs-mid">
                    <img className="vs-vs" src={asset("/ui/versus/vs.webp")} alt="" draggable={false} />
                    {games > 1 && (
                        <div className="vs-gems" aria-hidden="true">
                            {Array.from({ length: games }, (_, i) => <i key={i} className={i < mine ? "is-mine" : i >= games - rivals ? "is-rivals" : ""} />)}
                        </div>
                    )}
                </div>
                <div className="vs-side vs-side--rival">
                    {duelist ? <span className="medal medal--red" aria-hidden="true"><i className="vs-face" style={faceStyle(duelist)} /></span> : <Medallion name={rival} userId={rivalFace?.id} avatar={rivalFace?.avatar} tone="red" />}
                    <b className="vs-name" style={fit(rival)}>{rival}</b>
                    <div className="vs-deck"><img src={CARD_BACK} alt="" /><span>Face-down</span></div>
                </div>
            </div>
            <p className="dl-said" aria-live="polite">{said}</p>

            {on && <button type="button" className="dl-btn dl-btn--main dl-btn--wide" onClick={() => go(challenge)}>Back to your match</button>}
            {theirs && (
                <div className="dl-row">
                    <button type="button" className="dl-btn dl-btn--main" disabled={!deckId || busy} onClick={() => run(async () => { markDeckUsed(deckId); go(await acceptDuel(challenge.id, deckId)); })}>Accept</button>
                    <button type="button" className="dl-btn dl-btn--quiet" disabled={busy} onClick={() => run(() => declineDuel(challenge.id))}>Decline</button>
                </div>
            )}
            {mineWaiting && <button type="button" className="dl-btn dl-btn--quiet" disabled={busy} onClick={() => run(() => declineDuel(challenge.id))}>Withdraw it</button>}
            {open && !challenge && (
                <button type="button" className="dl-btn dl-btn--main dl-btn--wide" disabled={!deckId || busy} onClick={() => run(async () => { markDeckUsed(deckId); if (bot) go(await startDuel(seriesId, deckId, "run")); else await startDuel(seriesId, deckId, "rival"); })}>
                    <SwordsGlyph /> {bot ? "Duel" : "Challenge"} {rival}
                </button>
            )}
            <p className="dl-rules">Played by {era.name}: {era.changes[0]?.toLowerCase()}.</p>
            {!bot && <button type="button" className="rm-back" onClick={onBack}><span>Played it somewhere else?</span> <span>Record the result <svg className="rm-arrow" viewBox="0 0 30 20" aria-hidden="true"><path d="M3 10h23M18 3l8 7-8 7" /></svg></span></button>}
        </div>
    );
}
