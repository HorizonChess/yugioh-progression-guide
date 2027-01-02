"use client";

import { rivalOf } from "@/lib/rival";
import { beforeMatch, recallMatch } from "@/lib/rival-lines";
import { useWelcome } from "@/lib/guide/welcome";
import { useTour } from "@/lib/guide/useTour";
import { alertRepoError, useProgression } from "@/context/ProgressionContext";
import { RepoError, type PendingReport } from "@/lib/repo/types";
import { fetchAllSets, CardSet } from "@/lib/api";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import RecordMatch from "@/components/record-match/RecordMatch";
import WinnersWheel from "@/components/record-match/WinnersWheel";
import DefeatAct from "@/components/record-match/DefeatAct";
import GuideSprite from "@/components/layout/GuideSprite";
import RivalSprite, { RivalFigure, RivalWords } from "@/components/layout/RivalSprite";
import { usePlayColumn } from "@/lib/useIsPhone";
import { resultLine, waitingLine } from "@/lib/guide/lines";
import { guide } from "@/lib/guide/store";
import PendingReportPanel from "@/components/record-match/PendingReportPanel";
import { useAuth } from "@/context/AuthContext";
import { SPIN_PRIZE, wheelPrizesFor } from "@ygo/shared";
import { asset } from "@/lib/utils";
import type { WheelPrize } from "@/lib/rewards";
import DuelLauncher from "@/components/duel/DuelLauncher";
import Loader from "@/components/ui/Loader";
import { uiMoment } from "@/lib/ui-sound";
import "@/components/record-match/record-match.css";

/** The board's art, handed to its CSS through asset() (which knows the base path). */
const ART = {
    "--rm-stone": `url('${asset("/ui/record-match/stone.webp")}')`,
    "--rm-frieze": `url('${asset("/ui/record-match/frieze.webp")}')`,
    "--rm-tab-win": `url('${asset("/ui/record-match/tablet-win.webp")}')`,
    "--rm-tab-win-lines": `url('${asset("/ui/record-match/tablet-win-lines.webp")}')`,
    "--rm-tab-lose": `url('${asset("/ui/record-match/tablet-lose.webp")}')`,
    "--rm-tab-lose-lines": `url('${asset("/ui/record-match/tablet-lose-lines.webp")}')`,
} as React.CSSProperties;

/**
 * The Play / Record screen (route: /record-match): one temple-stone board. The opponent's pack
 * sits in a niche on the left; on the right the acts take turns:
 *
 *   play   → in duo, the rival's match played here (the default): challenge them, or answer theirs
 *   record → the two stone tablets (Victory / Defeat), for a duel played somewhere else
 *   WIN    → the Winner's Wheel; its prize takes the pack's place → Claim → /rewards
 *   LOSS   → the bowed tablet lit and 3 Pity Packs dealt → Claim → /rewards
 *   DUO    → the reported result waits for the rival (or for this player to confirm it)
 *
 * Reporting the result books the reward (a wheel spin or pity packs) and advances the set;
 * the wheel belongs to the win, so an unspun one comes up here before anything else (after a duel
 * played in the app, or for one left unspun).
 */
type Stage = "board" | "wheel" | "defeat";

export default function RecordMatchPage() {
    const { matchHistory, reportMatch, confirmReport, rejectReport, spin, currentSetIndex, series, savedDecks, rewards, isGuideVisible } = useProgression();
    const userId = useAuth().user?.id;
    // The rival's match can be played here (a duo run, or a solo one against a bot rival); practice is the Bots Arena's.
    const canDuel = !!series && !series.finished && !!userId && (series.mode === "duo" || !!series.rival);
    const router = useRouter();
    const reduceMotion = useReducedMotion();
    const column = usePlayColumn();
    const [sets, setSets] = useState<CardSet[]>([]);
    const [loading, setLoading] = useState(true);
    const [stage, setStage] = useState<Stage>("board");
    /** On the board: play the duel here (the default), or record one played somewhere else. */
    const [act, setAct] = useState<"play" | "record">("play");
    /** The set the recorded match was on: it stays on the board once the run has moved to the next one. */
    const [played, setPlayed] = useState<CardSet | null>(null);
    /** The unspun reward the wheel is for. */
    const [spinRewardId, setSpinRewardId] = useState<string | null>(null);

    useEffect(() => {
        async function loadSets() {
            const data = await fetchAllSets();
            setSets(data);
            setLoading(false);
        }
        loadSets();
        // /record-match?record=1 opens on recording a duel played elsewhere.
        // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the URL
        if (new URLSearchParams(window.location.search).get("record")) setAct("record");
    }, []);

    // A win's wheel is spun then and there: one not spun yet takes the board before the next match.
    const unspun = stage === "board" ? rewards.find((r) => r.status === "available" && r.prizeId === SPIN_PRIZE.id) : undefined;
    if (unspun) {
        setSpinRewardId(unspun.id);
        setStage("wheel");
    }

    // Win rate and current streak from match history
    const wins = matchHistory.filter((m) => m.winner === "player").length;
    const total = matchHistory.length;
    const losses = total - wins;
    const winRate = total > 0 ? `${Math.round((wins / total) * 100)}%` : "--";

    // Current run of same-result matches: +N wins or -N losses.
    let streak = 0;
    for (const match of [...matchHistory].reverse()) {
        const step = match.winner === "player" ? 1 : -1;
        if (streak !== 0 && Math.sign(streak) !== step) break;
        streak += step;
    }
    const streakDisplay = streak === 0 ? "--" : streak > 0 ? `+${streak}` : `${streak}`;

    // Reporting advances the set and books the reward (a wheel spin or pity
    // packs) at once; the act that follows only spends it.
    // In duo the result waits for the rival; the page then shows it as pending.
    // Yugi on the result. In solo the opponent is the set; in duo, the rival.
    const rivalName = rivalOf(series, userId)?.name ?? "your rival";
    const tour = useTour();
    const cheer = (won: boolean) => {
        // On the tour: after his word on the result, where the prize is kept.
        tour.did("duel");
        const after = won ? (streak > 0 ? streak + 1 : 1) : streak < 0 ? streak - 1 : -1;
        guide.say(resultLine(won, { mode: series?.mode ?? "solo", rival: rivalName, streak: after, next: sets[currentSetIndex + 1]?.set_name, seed: won ? wins : losses }));
    };

    const handleRecordMatch = async (winner: "player" | "opponent") => {
        setPlayed(sets[currentSetIndex] ?? null);
        try {
            const outcome = await reportMatch(winner === "player");
            if (outcome.status === "pending") setPlayed(null);
            if (outcome.status === "pending") return void guide.say(waitingLine(rivalName, total));
            cheer(winner === "player");
            uiMoment(winner === "player" ? "victory" : "defeat");
            if (winner !== "player") setTimeout(() => uiMoment("deal"), 900); // the pity packs land under the tablet
            setSpinRewardId(outcome.reward.id);
            setStage(winner === "player" ? "wheel" : "defeat");
        } catch (error) {
            setPlayed(null);
            alertRepoError(error);
        }
    };

    // Confirming the rival's report books both rewards; this player's then plays out here.
    // The answered report stays on screen until the next act takes over.
    const [answered, setAnswered] = useState<PendingReport | null>(null);
    /** The prize the wheel landed on: it takes the pack's place in the niche. */
    const [won, setWon] = useState<WheelPrize | null>(null);
    const answerReport = async (confirm: boolean) => {
        const report = series?.pendingReport;
        if (!report) return;
        try {
            if (!confirm) return await rejectReport(report.id);
            setAnswered(report);
            const reward = await confirmReport(report.id);
            cheer(reward.prizeId === "wheel-spin");
            setSpinRewardId(reward.id);
            setStage(reward.prizeId === "wheel-spin" ? "wheel" : "defeat");
        } catch (error) {
            setAnswered(null);
            alertRepoError(error);
        }
    };

    const toRewards = () => router.push("/rewards");
    const toTimeline = () => router.push("/timeline");

    // The first time the "how did it go?" board is up.
    const choosing = !loading && stage === "board" && !!sets[currentSetIndex] && !(series?.mode === "duo" && (series.pendingReport ?? answered));
    useWelcome("record-match", choosing, { mode: series?.mode, rival: rivalOf(series, userId)?.name });

    // What a bot rival has to say before the next match: chosen once for each (saying it marks it as heard, and the run's data can be read again meanwhile).
    const speaker = rivalOf(series, userId)?.duelist?.id, onSet = sets[currentSetIndex]?.set_name;
    const said = `${series?.id}:${matchHistory.length}`;
    const [word, setWord] = useState<{ said: string; line: string | null } | null>(null);
    if (speaker && series && onSet && word?.said !== said) setWord({ said, line: beforeMatch(speaker, matchHistory, { run: series.id, set: onSet, last: recallMatch(series.id, matchHistory.at(-1)) }) });
    const before = word?.said === said ? word.line : null;

    if (loading) {
        return (
            <div className="h-full flex items-center justify-center">
                <Loader />
            </div>
        );
    }

    const pending = series?.mode === "duo" ? (series.pendingReport ?? answered) : null;
    // (A wheel opened for a reward from earlier is for the set that reward was won on.)
    const wonOn = stage === "wheel" ? rewards.find((r) => r.id === spinRewardId)?.wonFromPackName : undefined;
    const shownName = pending?.setName ?? wonOn;
    const currentSet = (shownName && sets.find((s) => s.set_name === shownName)) || played || sets[currentSetIndex];
    const foe = rivalOf(series, userId);
    const rival = foe?.name ?? "Your rival";

    // The acts change on one board: the one leaving fades and sinks, the next rises in.
    const enter = reduceMotion ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.97 };
    const shown = { opacity: 1, y: 0, scale: 1 };
    const leave = reduceMotion ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.97 };
    const motionProps = { initial: enter, animate: shown, exit: leave, transition: { duration: reduceMotion ? 0.2 : 0.35, ease: "easeOut" as const } };

    /** The duel launcher is up: on a tall phone the board is laid out around it (see record-match.css). */
    const playing = stage === "board" && !pending && !!currentSet && !!series && canDuel && (act === "play" || !!series.rival);
    const head = stage === "wheel" ? "Victory reward" : stage === "defeat" ? "Match result" : pending ? "Duo series" : playing ? "Play the duel" : "Record the duel";
    const pack = currentSet?.set_image;
    /** The bot rival the next match is against: on the board in person, with a word to say. */
    const facing = playing ? foe?.duelist?.id : undefined;
    const stats = (
        <div className="rm-stats">
            <div className="rm-stat"><small>Win rate</small><b>{winRate}</b></div>
            <div className="rm-stat"><small>Streak</small><b>{streakDisplay}</b></div>
            <div className="rm-stat"><small>Record</small><b>{total ? `${wins}–${losses}` : "--"}</b></div>
        </div>
    );

    return (
        <div className={`rm-screen ${isGuideVisible ? "" : "rm-screen--alone"}`}>
            <div className={`rm-board ${playing ? "rm-board--play" : ""}`} style={ART}>
                <div className="rm-head">
                    {/* The way back is at the head of the board, apart from the act's own choices below. */}
                    <button type="button" className="rm-home" onClick={toTimeline} aria-label="Back to campaign">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4.5 7.5 12l7.5 7.5" /></svg>
                        <span>Campaign</span>
                    </button>
                    <b><span className="rm-gilt">{head}</span></b>
                </div>
                <div className="rm-main">
                    <div className={`rm-foe ${column && facing ? "rm-foe--faced" : ""} ${won ? "rm-foe--won" : ""} ${stage === "wheel" ? "rm-foe--wheel" : ""}`}>
                        <div className="rm-niche">
                            {pack && <img src={pack} alt={`${currentSet?.set_name ?? ""} pack`} />}
                            <div className="rm-medal" aria-hidden={!won}><b>{won?.short}</b></div>
                        </div>
                        {column && facing && <RivalFigure duelist={facing} />}
                        <small>{foe ? "Dueling on" : "Your opponent"}</small>
                        <b className="rm-foe__name rm-gilt">{pending?.setName ?? currentSet?.set_name ?? "Unknown duelist"}</b>
                        {column && facing && before ? <RivalWords key={said} duelist={facing} says={before} once={said}>{stats}</RivalWords> : stats}
                    </div>

                    <div className="rm-stage">
                        <AnimatePresence mode="wait" initial={false}>
                            {stage === "board" && pending && (
                                <motion.div key="pending" className="rm-act" {...motionProps}>
                                    <PendingReportPanel report={pending} rival={rival} mine={pending.reporterId === userId} onAnswer={answerReport} />
                                </motion.div>
                            )}
                            {/* Playing here comes first; a duel played somewhere else is recorded from the link under it. */}
                            {playing && series && currentSet && (
                                <motion.div key="duel" className="rm-act rm-act--scroll" {...motionProps}>
                                    <DuelLauncher seriesId={series.id} you={series.members.find((m) => m.id === userId)?.duelistName ?? "You"} rival={rival} rivalFace={foe?.member} duelist={foe?.duelist} decks={savedDecks} setDate={currentSet.tcg_date} onBack={() => setAct("record")} />
                                </motion.div>
                            )}
                            {stage === "board" && !pending && currentSet && !playing && (
                                <motion.div key="board" className="rm-act rm-act--choose" {...motionProps}>
                                    <RecordMatch onRecord={handleRecordMatch} rival={series?.mode === "duo" ? rival : undefined} />
                                    {canDuel && <button type="button" className="rm-back" onClick={() => setAct("play")}><svg className="rm-arrow" viewBox="0 0 30 20" aria-hidden="true"><path d="M27 10H4M12 3l-8 7 8 7" /></svg> Play it here instead</button>}
                                </motion.div>
                            )}
                            {stage === "wheel" && (
                                <motion.div key="wheel" className="rm-act" {...motionProps}>
                                    <WinnersWheel
                                        prizes={wheelPrizesFor(series?.rival ? "duo" : (series?.mode ?? "solo"))}
                                        spin={() => (spinRewardId ? spin(spinRewardId) : Promise.reject(new RepoError("No reward to spin")))}
                                        onSpinComplete={setWon}
                                        onClaim={toRewards}
                                    />
                                </motion.div>
                            )}
                            {stage === "defeat" && (
                                <motion.div key="defeat" className="rm-act" {...motionProps}>
                                    <DefeatAct onClaimPity={toRewards} packImage={pack} />
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>
                </div>
            </div>

            {!column && facing && before && <RivalSprite duelist={facing} says={before} once={said} />}
            <GuideSprite />
        </div>
    );
}
