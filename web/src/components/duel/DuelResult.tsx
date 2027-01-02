import { useEffect, useMemo, type CSSProperties } from "react";
import { STARTER_DECKS, borrowedDeck, type DuelState } from "@ygo/shared";
import { alreadyLent } from "@/lib/guide/arena";
import CartoucheButton from "@/components/ui/CartoucheButton";
import { afterGame, howItEnded, rememberMatch } from "@/lib/rival-lines";
import RivalSprite from "@/components/layout/RivalSprite";
import { faceStyle } from "./duelist-face";
import { uiMoment } from "@/lib/ui-sound";

/** The motes of gold that rise behind a win: where across, how big, how long the climb, when it starts, how far it sways. */
const MOTES = Array.from({ length: 18 }, (_, i) => {
    const r = (n: number) => ((i * 7919 + n * 104729) % 1000) / 1000;
    return { "--x": `${4 + r(1) * 92}%`, "--s": `${3 + r(2) * 5}px`, "--t": `${6 + r(3) * 7}s`, "--d": `${0.6 + r(4) * 7}s`, "--sway": `${-40 + r(5) * 80}px` } as CSSProperties;
});

/**
 * The end of a game: who won and why, the match's score, and the way on. It arrives in steps, not
 * all at once: the field darkens under the word, a rule draws out, then the rest unfolds line by
 * line (duel-field.css, `.df-result`). Winning a match against a duelist of the Bots Arena for the
 * first time also shows the deck it lends (`prize`).
 */
export default function DuelResult({ result, match, rival, board, prize, onLeave, onNext }: {
    result: NonNullable<DuelState["result"]>;
    /** The match this game is part of (a single game against the bot is a match of one). */
    match: DuelState["match"];
    /** `bot`: a practice match, which counts for nothing (a bot rival's does). */
    rival: { name: string; bot: boolean; /** A run's bot rival has a word to say about it: who, in which run, on which set. */ speaks?: { duelist: string; run: string; set: string } };
    /** The board as the game ended: both players' life points, and the turn. */
    board?: { id: string; lp: [me: number, opp: number]; turn: number };
    /** The deck won by winning the match (the duelist's own, as `id:era`). */
    prize?: string;
    onLeave: (result: "win" | "loss" | "draw" | null) => void;
    onNext?: (duelId: string) => void;
}) {
    // (A single game against the bot is a match of one: it reads as a plain duel.)
    const told = result.calledOff || match?.games === 1 ? undefined : match;
    // The server books the game a moment after it ends: until then, this game is added to the score here.
    const late = told && !told.over && !told.next && result.winner && told.score[0] + told.score[1] < told.game;
    const score: [number, number] = told ? [told.score[0] + (late && result.winner === "me" ? 1 : 0), told.score[1] + (late && result.winner === "opp" ? 1 : 0)] : [0, 0];
    const decided = !!told && Math.max(...score) * 2 > told.games;
    const m = told && { ...told, score, ...(late && decided ? { over: true, winner: result.winner } : {}) };
    // A game of a match that isn't decided yet: on to the next. Otherwise it's over, and the match's winner counts.
    const going = m && !m.over;
    const winner = m?.over ? (m.winner ?? null) : result.winner;
    const title = result.calledOff ? "Duel called off"
        : going ? (result.winner === "me" ? `You win game ${m.game}!` : result.winner === "opp" ? `${rival.name} wins game ${m.game}` : `Game ${m.game} is a draw`)
        : m ? (winner === "me" ? "You win the match!" : winner === "opp" ? `${rival.name} wins the match` : "The match is a draw")
        : winner === "me" ? "You win!" : winner === "opp" ? `${rival.name} wins` : "A draw";
    const booked = !rival.bot && (result.calledOff ? "Nothing was recorded. You can challenge each other again."
        : going ? "Best of 3: the result counts once the match is decided."
        : winner === null ? "A draw: it doesn't count for your run." : "It counts for your run.");
    // The deck this win lends, if the arena didn't know it as won already.
    const won = !going && !result.calledOff && winner === "me" && prize && !STARTER_DECKS.includes(prize) && !alreadyLent(prize) ? borrowedDeck(prize) : undefined;
    // The deck a win lends is heard as its line comes up.
    const lent = !!won;
    useEffect(() => {
        if (!lent) return;
        const timer = setTimeout(() => uiMoment("unlock"), 2300);
        return () => clearTimeout(timer);
    }, [lent]);
    // His word on it, chosen once (saying it marks it as heard).
    const how = board && result.winner ? howItEnded({ winnerLp: board.lp[result.winner === "me" ? 0 : 1], turn: board.turn, reason: result.reason }) : null;
    const speaker = result.calledOff ? undefined : rival.speaks?.duelist, whose = going ? result.winner : winner, over = !going, decider = !!m && m.score[0] > 0 && m.score[1] > 0;
    const id = board?.id ?? "";
    const says = useMemo(() => (speaker ? afterGame(speaker, { over, winner: whose, id, how, decider }) : null), [speaker, over, whose, id, how, decider]);
    const run = rival.speaks?.run, set = rival.speaks?.set;
    useEffect(() => {
        if (speaker && over && whose && run && set) rememberMatch({ run, set, won: whose === "me", how });
    }, [speaker, over, whose, run, set, how]);
    const tone = result.calledOff ? "quiet" : (going ? result.winner : winner) ?? "draw";
    return (
        <div className={`df-result df-result--${tone}`}>
            {tone === "me" && (
                <div className="df-result__light" aria-hidden="true">
                    <i className="df-result__bloom" />
                    <i className="df-result__flare" />
                    {MOTES.map((m, i) => <i key={i} className="df-result__mote" style={m} />)}
                </div>
            )}
            <div className="df-result__stack">
                <h2 className="df-result__title">{title}</h2>
                <i className="df-result__rule" aria-hidden="true" />
                <div className="df-result__more">
                    <div className={`df-result__card df-result__card--${result.winner ?? "draw"}`}>
                        <p>{result.reason}</p>
                        {m && <p className="df-result__score" aria-label={`You ${m.score[0]}, ${rival.name} ${m.score[1]}`}><span>You</span><b>{m.score[0]}</b><i>–</i><b>{m.score[1]}</b><span>{rival.name}</span></p>}
                        {booked && <p className="df-result__note">{booked}</p>}
                        {won && (
                            <div className="df-result__prize" role="status">
                                <span className="df-result__face" style={faceStyle(won.duelist)} />
                                <span><small>Deck unlocked</small><b>{won.duelist.name} · {won.label}</b><em>Pick it under Your deck in the Bots Arena.</em></span>
                            </div>
                        )}
                        {going ? <CartoucheButton className="df-result__go" disabled={!m.next} onClick={() => m.next && onNext?.(m.next)}>On to game {m.game + 1}</CartoucheButton> : (
                            <CartoucheButton className="df-result__go" next={winner === "me" && !rival.bot} onClick={() => onLeave(result.calledOff || winner === null ? null : winner === "me" ? "win" : "loss")}>
                                {rival.bot || result.calledOff || winner === null ? "Back to the board" : winner === "me" ? "To your reward" : "To your pity packs"}
                            </CartoucheButton>
                        )}
                    </div>
                </div>
            </div>
            {/* (Once the card has unfolded.) */}
            {says && <RivalSprite duelist={speaker!} says={says} stays after={1900} />}
        </div>
    );
}
