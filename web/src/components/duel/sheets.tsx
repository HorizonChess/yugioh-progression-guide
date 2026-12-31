"use client";

import { isValidElement, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { DuelView, PromptCard } from "@ygo/shared";
import { cardImage } from "./parts";
import { useSteady } from "./useSteady";

/**
 * Fades are run frame by frame, not handed to the browser: a browser-run opacity animation (framer's
 * "accelerated" path) drops its end value for one frame as it finishes, so a menu fading in blinks
 * out and one fading out blinks back. An `onUpdate` handler keeps framer on its own frame loop.
 */
export const STEADY = { onUpdate: () => {} };

/** A button in a question's sheet. */
export const option = (label: string, run: () => void, extra: { note?: string; disabled?: boolean; quiet?: boolean } = {}) => (
    <button key={label + (extra.note ?? "")} type="button" className={`df-opt ${extra.quiet ? "df-opt--quiet" : ""}`} disabled={extra.disabled} onClick={run}>
        <span>{label}</span>{extra.note && <small>{extra.note}</small>}
    </button>
);

/** Builds a question as a sheet (phones) or a panel (wide screens). */
export function sheetMaker({ tucked, setTucked, promptKey, isPhone, handPick, look }: {
    tucked: string | null;
    setTucked: (key: string | null) => void;
    promptKey: string;
    isPhone: boolean;
    handPick: boolean;
    look: (code: number) => void;
}) {
    const sheet = (title: string, body: ReactNode, opts: { text?: string; code?: number; compact?: boolean; onSwipe?: () => void } = {}) => (
        !opts.onSwipe && tucked === promptKey ? (
            <motion.button key="tab" type="button" className="df-tab" {...STEADY} onClick={() => setTucked(null)}
                initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 30, opacity: 0 }}>
                <span aria-hidden>▲</span> {title}
            </motion.button>
        ) : (
        // A question is keyed "sheet" (it stays up through the gap to the next one); something you
        // opened yourself (the duel menu, a list of cards) is "menu", and goes as soon as you close it.
        <motion.div key={opts.onSwipe ? "menu" : "sheet"} {...STEADY} className={`df-sheet ${opts.compact ? "df-sheet--compact" : ""} ${opts.compact && handPick ? "df-sheet--over-hand" : ""}`}
            initial={{ y: "70%", opacity: 1 }} animate={{ y: 0, opacity: 1 }} exit={{ y: "70%", opacity: 0 }} transition={{ type: "spring", stiffness: 420, damping: 36 }}
            drag={isPhone ? "y" : false} dragDirectionLock dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.9 }}
            onDragEnd={(_, info) => {
                if (info.offset.y > 70 || info.velocity.y > 500) (opts.onSwipe ?? (() => setTucked(promptKey)))();
            }}>
            <div className="df-sheet__grip" />
            <div className="df-sheet__head">
                {opts.code ? <img className="df-sheet__thumb" src={cardImage(opts.code)} alt="" onClick={() => look(opts.code!)} /> : null}
                <div>
                    <h2 className="df-sheet__title">{title}</h2>
                    {opts.text && <p className="df-sheet__text">{opts.text}</p>}
                </div>
            </div>
            {body}
        </motion.div>
        )
    );
    return sheet;
}

export type Sheet = ReturnType<typeof sheetMaker>;

export function listPickMaker({ isPhone, eyed, setEyed, setDetail, promptKey, look, name, view }: {
    isPhone: boolean;
    eyed: { key: string; id: number } | null;
    setEyed: (eyed: { key: string; id: number } | null) => void;
    setDetail: (code: number) => void;
    promptKey: string;
    look: (code: number) => void;
    name: (code: number) => string;
    view: DuelView;
}) {
    // `ordered`: the order they're picked in counts (the first goes on top), so each picked card shows its place.
    // Cards chosen from a list (a Deck, a Graveyard, a hand shown): each can be read before it's
    // chosen. A wide screen shows the card you point at in the detail panel, and a tap chooses. A
    // phone has no pointing: the first tap asks "Select" or "Details" on the card itself.
    const listPick = (list: PromptCard[], selected: number[], onTap: (id: number) => void, ordered?: boolean) => (
        <div className="df-sheet__list">
            {list.map((c) => {
                const on = selected.includes(c.id);
                const body = <>
                    <img src={c.code ? cardImage(c.code) : cardImage(0)} alt="" />
                    {ordered && on && <b className="df-listcard__order">{selected.indexOf(c.id) + 1}</b>}
                    <span>{c.code ? name(c.code) : c.where === "hand" ? "A card in their hand" : "Face-down card"}</span>
                    <small>{c.side === "opp" ? `${view.opp.name}'s ` : ""}{c.where === "grave" ? "Graveyard" : c.where === "banished" ? "banished" : c.where === "deck" ? "Deck" : c.where === "extra" ? "Extra Deck" : c.where}</small>
                </>;
                if (isPhone && c.code > 0 && eyed?.key === promptKey && eyed.id === c.id) return (
                    <div key={c.id} className={`df-listcard is-eyed ${on ? "is-picked" : ""}`}>
                        {body}
                        <div className="df-listcard__ask">
                            <button type="button" className="df-pop__btn" onClick={() => (setEyed(null), onTap(c.id))}>{on ? "Unselect" : "Select"}</button>
                            <button type="button" className="df-pop__btn df-pop__btn--quiet" onClick={() => look(c.code)}>Details</button>
                        </div>
                    </div>
                );
                return (
                    <button key={c.id} type="button" className={`df-listcard ${on ? "is-picked" : ""}`}
                        onMouseEnter={() => !isPhone && c.code > 0 && setDetail(c.code)}
                        onClick={() => (isPhone && c.code > 0 ? setEyed({ key: promptKey, id: c.id }) : onTap(c.id))}>
                        {body}
                    </button>
                );
            })}
        </div>
    );
    return listPick;
}

/**
 * The question on screen. A sheet stays up, inert, through the moment between one question and
 * the next (see useSteady): the next one takes its place where it stands, so menus never blink.
 */
export function SteadyQuestion({ question, hold }: { question: ReactNode; hold: boolean }) {
    const sheet = isValidElement(question) && question.key === "sheet";
    const { value, lingering } = useSteady(question ? { node: question, linger: sheet } : null, 450, hold);
    return (
        <div className={`df-question ${lingering ? "is-lingering" : ""}`}>
            <AnimatePresence>{value?.node}</AnimatePresence>
        </div>
    );
}
