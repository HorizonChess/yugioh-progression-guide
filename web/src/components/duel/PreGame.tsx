"use client";

import { useEffect, useMemo, useState } from "react";
import type { DuelPregameView, MatchDeck, PregameAction, RpsHand } from "@ygo/shared";
import { fetchCardsByIds, type Card } from "@/lib/api";
import { CARD_BACK, cardImage } from "./parts";
import RpsShowdown, { RPS_HANDS, RpsCard, handLabel } from "./RpsShowdown";
import "./duel-launcher.css";

/*
 * Before a game of a match (best of 3, or against the bot a single game). Game 1: rock-paper-scissors, and its winner chooses who
 * goes first. Games 2 and 3: both players may swap cards with their side deck, and the loser of
 * the last game chooses who goes first. The server keeps what each player has done; this shows it
 * and sends the next step.
 */

/** How long a tie's showdown stays before the next throw. */
const TIE_MS = 2800;

/** The rock-paper-scissors showdown of this duel was seen here: the board doesn't play it again. */
export const rpsSeenKey = (duelId: string) => `ygo-rps-seen:${duelId}`;
/** How long the showdown must be on screen to count as seen (its cards turn over and strike by then). */
const RPS_SEEN_MS = 2400;

/**
 * Rock-paper-scissors lost to a rival who chose at once (the bot): your throw started the game, so the
 * showdown plays here, before the decks are shuffled and dealt, and the game opens on Duel!. (It was
 * played on the board, over the opening deal: you saw the result only once the game had started.)
 */
export function RpsResult({ duelId, rps, first, rival, onDuel }: {
    duelId: string;
    rps: { mine: RpsHand; theirs: RpsHand; won: boolean };
    /** You go first. */
    first: boolean;
    rival: string;
    onDuel: () => void;
}) {
    const go = () => {
        // Seen: the board doesn't play it again.
        sessionStorage.setItem(rpsSeenKey(duelId), "1");
        onDuel();
    };
    const winnerFirst = first === rps.won;
    return (
        <div className="df-arena">
            <div className="df-rps" onClick={go}>
                <RpsShowdown mine={rps.mine} theirs={rps.theirs} rival={rival}>
                    <p className="df-rps__first">{rps.won ? "You" : rival} chose to go {winnerFirst ? "first" : "second"}.</p>
                    <button type="button" className="df-opt">Duel!</button>
                </RpsShowdown>
            </div>
        </div>
    );
}

export default function PreGame({ duelId, view, busy, onAct, onGiveUp }: {
    duelId: string;
    view: DuelPregameView;
    /** A step is on its way to the server. */
    busy: boolean;
    onAct: (action: PregameAction) => void;
    onGiveUp: () => void;
}) {
    const rival = view.rival.name;
    const { chooser, rps, siding } = view;
    // Set when you throw, to the ties there had been, until the round is decided; a tie's showdown, while it plays.
    const [thrownAfter, setThrownAfter] = useState<number | null>(null);
    const [tie, setTie] = useState<{ hand: RpsHand; round: number } | null>(null);
    // (The last tie stays in the view while the next throw is on its way: only one more tie is news.)
    if (thrownAfter !== null && rps?.tied && !rps.mine && (rps.ties ?? 0) > thrownAfter) {
        setThrownAfter(null);
        setTie({ hand: rps.tied, round: rps.ties ?? 0 });
    }
    if (thrownAfter !== null && chooser) setThrownAfter(null);
    useEffect(() => {
        if (!tie) return;
        const t = setTimeout(() => setTie(null), TIE_MS);
        return () => clearTimeout(t);
    }, [tie]);
    const decided = chooser?.why === "rps" && chooser.hands ? chooser.hands : null;
    // Seen here when you won (you choose here, under it), or once it's had time to play out: when
    // the bot won, it chooses at once and the board replaces this before the cards turn over, so
    // the board plays the showdown instead.
    const mineToChoose = chooser?.side === "me";
    useEffect(() => {
        if (!decided) return;
        const t = setTimeout(() => sessionStorage.setItem(rpsSeenKey(duelId), "1"), mineToChoose ? 0 : RPS_SEEN_MS);
        return () => clearTimeout(t);
    }, [decided, duelId, mineToChoose]);
    const throwHand = (hand: RpsHand) => {
        setThrownAfter(rps?.ties ?? 0);
        setTie(null);
        onAct({ rps: hand });
    };
    return (
        <div className="df-arena">
            <div className="df-waiting dl pg">
                <b className="rm-ask">{view.games === 1 ? "A single game" : `Game ${view.game} of ${view.games}`}</b>
                {view.games > 1 && <div className="pg-score" aria-label={`You ${view.score[0]}, ${rival} ${view.score[1]}`}>
                    <span>You</span><b>{view.score[0]}</b><i>–</i><b>{view.score[1]}</b><span>{rival}</span>
                </div>}

                {rps && (tie ? (
                    <div className="dl-card"><RpsShowdown key={`tie-${tie.round}`} mine={tie.hand} theirs={tie.hand} rival={rival} compact /></div>
                ) : (
                    <div className="dl-card">
                        <p>Rock, paper, scissors: the winner chooses who goes first.</p>
                        {rps.mine ? (
                            <div className="pg-thrown">
                                <span className="pg-thrown__card is-waiting"><img src={CARD_BACK} alt="" /></span>
                                <span className="pg-thrown__card"><RpsCard hand={rps.mine} /></span>
                                <p className="pg-wait">You threw {handLabel(rps.mine)}. Waiting for {rival}…</p>
                            </div>
                        ) : (
                            <div className="pg-hands">
                                {RPS_HANDS.map((h) => (
                                    <button key={h.hand} type="button" className="pg-rps" disabled={busy} onClick={() => throwHand(h.hand)} aria-label={h.label}>
                                        <RpsCard hand={h.hand} />
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                ))}

                {chooser && (
                    <div className="dl-card">
                        {decided && <RpsShowdown mine={decided.mine} theirs={decided.theirs} rival={rival} compact />}
                        <div className={`pg-choose ${decided ? "pg-after-rps" : ""}`}>
                        <p>
                            {chooser.why === "rps" ? (chooser.side === "me" ? "You won, so you choose who goes first." : `${rival} won, and chooses who goes first.`)
                                : chooser.why === "lost" ? (chooser.side === "me" ? "You lost the last game, so you choose who goes first." : `${rival} lost the last game, and chooses who goes first.`)
                                : chooser.side === "me" ? "The last game was a draw. The coin says you choose who goes first." : `The last game was a draw. The coin says ${rival} chooses who goes first.`}
                        </p>
                        {chooser.chosen ? <p className="dl-note">Chosen. The game starts once both decks are in.</p>
                            : chooser.side === "me" ? (
                                <div className="dl-row">
                                    <button type="button" className="dl-btn dl-btn--main" disabled={busy} onClick={() => onAct({ first: true })}>Go first</button>
                                    <button type="button" className="dl-btn" disabled={busy} onClick={() => onAct({ first: false })}>Go second</button>
                                </div>
                            ) : <p className="pg-wait">Waiting for {rival} to choose…</p>}
                        </div>
                    </div>
                )}

                {siding && (siding.done
                    ? <div className="dl-card"><p>Your deck is in.{siding.rivalDone ? "" : ` Waiting for ${rival}'s…`}</p></div>
                    : <SideDecking key={view.game} deck={siding.deck} rival={rival} rivalDone={siding.rivalDone} busy={busy} onDone={(deck) => onAct({ deck })} />)}

                {!view.rival.bot && <CallOff ask={view.callOff} alone={view.callOffAlone} rival={rival} busy={busy} onAct={onAct} />}

                <button type="button" className="rm-back" onClick={onGiveUp}>Give the match up</button>
            </div>
        </div>
    );
}

/**
 * Calling the match off before a game starts, with the rival's leave (as on the board): for a rival
 * who never throws a hand or hands in a deck. Nobody wins and nothing is recorded.
 */
function CallOff({ ask, alone, rival, busy, onAct }: { ask: DuelPregameView["callOff"]; alone: DuelPregameView["callOffAlone"]; rival: string; busy: boolean; onAct: (action: PregameAction) => void }) {
    if (ask === "asking") return (
        <div className="dl-card pg-calloff" role="alert">
            <p><b>{rival}</b> asks to call the match off. Nobody wins and nothing is recorded.</p>
            <div className="dl-row">
                <button type="button" className="dl-btn dl-btn--main" disabled={busy} onClick={() => onAct({ callOff: true })}>Call it off</button>
                <button type="button" className="dl-btn dl-btn--quiet" disabled={busy} onClick={() => onAct({ callOff: false })}>Keep playing</button>
            </div>
        </div>
    );
    if (ask === "asked") return (
        <div className="dl-card pg-calloff">
            <p>{alone?.now ? `${rival} hasn't answered for a day. You can end the match without them; nothing is recorded.` : `You asked to call the match off. Waiting for ${rival}…`}</p>
            {alone && !alone.now && <p>No answer by {new Date(alone.at).toLocaleString([], { weekday: "long", hour: "2-digit", minute: "2-digit" })}? Then you can end it alone.</p>}
            <div className="dl-row">{alone?.now && <button type="button" className="dl-btn dl-btn--main" disabled={busy} onClick={() => onAct({ callOff: true })}>End the match</button>}<button type="button" className="dl-btn dl-btn--quiet" disabled={busy} onClick={() => onAct({ callOff: false })}>Take it back</button></div>
        </div>
    );
    return (
        <button type="button" className="rm-back" disabled={busy} onClick={() => onAct({ callOff: true })} title={`Nobody wins and nothing is recorded, if ${rival} agrees`}>
            Call the match off
        </button>
    );
}

/** The deck between games: tap a card to move it between the main deck (or Extra Deck) and the side deck. */
function SideDecking({ deck, rival, rivalDone, busy, onDone }: { deck: MatchDeck; rival: string; rivalDone: boolean; busy: boolean; onDone: (deck: MatchDeck) => void }) {
    const [now, setNow] = useState<MatchDeck>(deck);
    const [cards, setCards] = useState<Map<number, Card>>(new Map());
    const all = useMemo(() => [...new Set([...deck.main, ...deck.extra, ...deck.side])], [deck]);
    useEffect(() => {
        fetchCardsByIds(all).then((list) => setCards(new Map(list.map((c) => [c.id, c]))));
    }, [all]);
    const isExtra = (id: number) => /Fusion|Synchro|XYZ|Link/i.test(cards.get(id)?.type ?? "");
    const without = (list: number[], at: number) => list.filter((_, i) => i !== at);
    const toSide = (from: "main" | "extra", at: number) => setNow((d) => ({ ...d, [from]: without(d[from], at), side: [...d.side, d[from][at]!] }));
    const fromSide = (at: number) => setNow((d) => {
        const id = d.side[at]!, to = isExtra(id) ? "extra" : "main";
        return { ...d, side: without(d.side, at), [to]: [...d[to], id] };
    });
    // Every part must end the size it started: one in, one out.
    const off = (["main", "extra", "side"] as const).filter((k) => now[k].length !== deck[k].length);
    const changed = (["main", "extra", "side"] as const).some((k) => [...now[k]].sort().join() !== [...deck[k]].sort().join());
    const row = (k: "main" | "extra" | "side", label: string, onTap: (i: number) => void) => (
        <div className="pg-part">
            <b className={now[k].length !== deck[k].length ? "is-off" : ""}>{label} <span>{now[k].length}/{deck[k].length}</span></b>
            <div className="pg-cards">
                {now[k].map((id, i) => (
                    <button key={`${id}:${i}`} type="button" className="pg-card" title={cards.get(id)?.name} aria-label={`${cards.get(id)?.name ?? "Card"} in the ${label}`} onClick={() => onTap(i)}>
                        <img src={cardImage(id)} alt="" />
                    </button>
                ))}
                {!now[k].length && <span className="dl-note">Empty</span>}
            </div>
        </div>
    );
    return (
        <div className="dl-card pg-siding">
            <p>Side decking{deck.side.length ? ": tap a card to move it between your deck and your side deck." : ": this deck has no side deck, so there's nothing to swap."}</p>
            {row("main", "Main Deck", (i) => toSide("main", i))}
            {deck.extra.length + deck.side.filter(isExtra).length > 0 && row("extra", "Extra Deck", (i) => toSide("extra", i))}
            {deck.side.length > 0 && row("side", "Side Deck", fromSide)}
            {off.length > 0 && <p className="dl-note">Each part keeps its size: for every card that goes in, one comes out.</p>}
            <div className="dl-row">
                <button type="button" className="dl-btn dl-btn--main" disabled={busy || off.length > 0} onClick={() => onDone(now)}>{changed ? "Play with these changes" : "Keep the deck as it is"}</button>
                {changed && <button type="button" className="dl-btn dl-btn--quiet" onClick={() => setNow(deck)}>Undo the changes</button>}
            </div>
            <p className="dl-note">{rivalDone ? `${rival}'s deck is in.` : `${rival} is side decking too.`}</p>
        </div>
    );
}
