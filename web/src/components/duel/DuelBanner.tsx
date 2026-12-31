"use client";

import { AnimatePresence, motion } from "framer-motion";
import type { DuelView, Side } from "@ygo/shared";
import { asset } from "@/lib/utils";
import { revealWords } from "./duel-words";
import { cardImage } from "./parts";
import { STEADY } from "./sheets";
import type { useDuel } from "./useDuel";

/** The coin a card flips and the die it rolls (tools/blender/render_props.py, packed by scripts/images/prop-art.mjs). */
const COIN = { heads: { backgroundImage: `url('${asset("/ui/duel/coin-heads.webp")}')` }, tails: { backgroundImage: `url('${asset("/ui/duel/coin-tails.webp")}')` } };
const DIE = [1, 2, 3, 4, 5, 6].map((n) => `url('${asset(`/ui/duel/die-${n}.webp`)}')`);

/** The banner over the board: an activation, a new turn, a coin, dice, a declaration, a reveal. */
export function DuelBanner({ banner, view, name, onAck }: {
    banner: ReturnType<typeof useDuel>["effects"]["banner"];
    view: DuelView;
    name: (code: number) => string;
    onAck: () => void;
}) {
    return (
    <AnimatePresence>
        {banner && (
            <motion.div key={banner.key} {...STEADY} className={`df-banner df-banner--${"side" in banner ? banner.side : "me"} df-banner--${banner.kind}`}
                initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 1.08 }} transition={{ type: "spring", stiffness: 380, damping: 26 }}>
                {banner.kind === "activate" && <>
                    <img src={cardImage(banner.code)} alt="" />
                    <div><h3>{name(banner.code)}</h3><p>Chain link {banner.link} · {banner.side === "me" ? "you" : view.opp.name}</p></div>
                </>}
                {banner.kind === "turn" && <div><h3>{banner.side === "me" ? "Your turn" : `${view.opp.name}'s turn`}</h3><p>Turn {banner.turn}</p></div>}
                {banner.kind === "coin" && (() => {
                    const b = banner;
                    const who = (side: Side) => (side === "me" ? "You" : view.opp.name);
                    const word = (r: "heads" | "tails") => (r === "heads" ? "Heads" : "Tails");
                    return (
                        <div className="df-toss">
                            <p>{b.call ? `${who(b.call.side)} call${b.call.side === "me" ? "" : "s"} ${b.call.heads ? "Heads" : "Tails"}` : `${who(b.side)} toss${b.side === "me" ? "" : "es"} a coin`}</p>
                            <div className="df-toss__coins">
                                {b.results.map((r, i) => (
                                    <span key={i} className={`df-coin is-${r}`} style={{ animationDelay: `${i * 0.15}s` }}>
                                        <i className="df-coin__face df-coin__face--heads" style={COIN.heads} />
                                        <i className="df-coin__face df-coin__face--tails" style={COIN.tails} />
                                    </span>
                                ))}
                            </div>
                            <h3 className="df-toss__result">
                                {b.results.map(word).join(", ")}
                                {b.call && b.results.length === 1 ? ((b.results[0] === "heads") === b.call.heads ? " · called right" : " · called wrong") : ""}
                            </h3>
                        </div>
                    );
                })()}
                {banner.kind === "declare" && (
                    <div className="df-declare">
                        <p>{banner.side === "me" ? "You declare" : `${view.opp.name} declares`}</p>
                        <b>{banner.code ? name(banner.code) : banner.text}</b>
                    </div>
                )}
                {banner.kind === "reveal" && (
                    <div className="df-reveal">
                        <p>{revealWords(banner, view.opp.name)}</p>
                        {banner.codes.length > 0 && (
                            <div className="df-reveal__cards">
                                {banner.codes.map((c, i) => <img key={i} src={cardImage(c)} alt={name(c)} style={{ animationDelay: `${i * 0.08}s` }} />)}
                            </div>
                        )}
                        {/* Up until you've had a look. */}
                        {banner.ack && (
                            <button type="button" className="df-reveal__ok" autoFocus onClick={onAck}>
                                Got it
                            </button>
                        )}
                    </div>
                )}
                {banner.kind === "dice" && (
                    <div className="df-toss">
                        <p>{banner.side === "me" ? "You roll" : `${view.opp.name} rolls`}</p>
                        <div className="df-toss__coins">
                            {banner.results.map((r, i) => <span key={i} className="df-die" role="img" aria-label={String(r)} style={{ animationDelay: `${i * 0.15}s`, backgroundImage: DIE[r - 1] }} />)}
                        </div>
                        <h3 className="df-toss__result">{banner.results.join(", ")}</h3>
                    </div>
                )}
            </motion.div>
        )}
    </AnimatePresence>
    );
}
