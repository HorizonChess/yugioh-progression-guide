"use client";

import { useEffect, useRef, useState } from "react";
import type { DuelPrompt, DuelView } from "@ygo/shared";
import { lesson } from "@ygo/duel/tutorial";
import { Sfx } from "@/components/packs/stage/fx";
import { asset } from "@/lib/utils";
import "./tutorial.css";

const STONE = `url('${asset("/ui/stone_texture.webp")}')`;
const PHASE = { BP: "Battle", M2: "Main 2", EP: "End" } as const;
const WON = "You did it! You read your cards, planned ahead, and found the way to win. One more thing: how to build a deck of your own.";

/** What there is to tap for the question: a picked-up card's choice first, then the card, the phase, or the sheet's option. */
function tapTarget(p: DuelPrompt): string {
    if (p.kind === "actions") {
        const a = p.actions[0];
        return a ? `.df-pop__btn:not(.df-pop__btn--quiet), .df-arena [data-uid="${a.uid}"]` : `.df-phase[aria-label="${PHASE[p.next[0]!.to]}"]`;
    }
    if (p.kind === "chain") return `.df-pop__btn:not(.df-pop__btn--quiet), .df-arena [data-uid="${p.options[0]!.uid}"]`;
    if (p.kind === "cards") return `.df-listcard__ask .df-pop__btn:not(.df-pop__btn--quiet), .df-sheet .df-listcard, .df-arena [data-uid="${p.cards[0]!.uid}"]`;
    if (p.kind === "position") return ".df-sheet .df-opt";
    return "";
}

/** The first thing on screen that matches, in the selectors' order. */
function find(target: string): Element | null {
    for (const sel of target.split(",")) for (const el of document.querySelectorAll(sel.trim())) if (el.getBoundingClientRect().width > 0) return el;
    return null;
}

/**
 * Yugi at your side in the tutorial's duel. He explains a step a tap at a time (the board waits), then says what to do, which stays
 * up, with a ring on what to tap, until it's done. He speaks from the half of the screen that what he points at isn't in.
 */
export default function TutorialCoach({ prompt, view, won, onDone }: { prompt: DuelPrompt | null; view: DuelView; won: boolean; onDone: () => void }) {
    const at = prompt ? lesson(prompt, view) : null;
    const id = won ? "won" : at ? `${at.step.turn}:${at.step.id}` : null;
    const [step, setStep] = useState<{ id: string | null; line: number }>({ id: null, line: 0 });
    /** Steps explained already: one come back to (a move taken back) only says what to do. */
    const [told, setTold] = useState<string[]>([]);
    if (step.id !== id) {
        setStep({ id, line: id && told.includes(id) ? Number.MAX_SAFE_INTEGER : 0 });
        if (id && !told.includes(id)) setTold([...told, id]);
    }
    const say = at?.step.say ?? [], explaining = !won && !!at && step.line < say.length;
    const text = won ? WON : explaining ? say[step.line]!.text : at?.step.do;
    const target = won || !at ? "" : explaining ? say[step.line]!.at ?? "" : tapTarget(at.prompt);

    const ring = useRef<HTMLDivElement>(null);
    const [high, setHigh] = useState(false);
    useEffect(() => {
        let frame = 0;
        const follow = () => {
            frame = requestAnimationFrame(follow);
            const el = target ? find(target) : null, r = el?.getBoundingClientRect(), box = ring.current;
            if (!box) return;
            box.style.opacity = r ? "1" : "0";
            if (!r) return;
            Object.assign(box.style, { left: `${r.left - 5}px`, top: `${r.top - 5}px`, width: `${r.width + 10}px`, height: `${r.height + 10}px` });
        };
        follow();
        return () => cancelAnimationFrame(frame);
    }, [target]);
    // Where he speaks from: settled as a line comes up, so he doesn't jump about while you act on it.
    useEffect(() => {
        const r = (target ? find(target) : null)?.getBoundingClientRect();
         
        setHigh(r ? r.top + r.height / 2 > innerHeight / 2 : at?.prompt.kind === "place" || at?.prompt.kind === "cards");
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once per line
    }, [text]);

    if (!text) return null;
    const next = () => {
        Sfx.key();
        if (won) onDone();
        else setStep((s) => ({ ...s, line: s.line + 1 }));
    };
    const waits = explaining || won;
    return (
        <>
            {/* While he explains, a tap anywhere moves him on. */}
            {waits && <button type="button" className="coach-veil" onClick={next} aria-label="Next" />}
            <div ref={ring} className={`coach-ring ${explaining ? "coach-ring--look" : ""}`} aria-hidden="true" />
            <div className={`coach ${high ? "coach--high" : ""}`} style={{ "--guide-stone": STONE } as React.CSSProperties}>
                <span className="coach__yugi"><img src={asset(won ? "/sprites/yugi_happy_guide.webp" : "/sprites/yugi_neutral_guide.webp")} alt="" /></span>
                <div className={`coach__tablet ${waits ? "" : "coach__tablet--do"}`} role="status">
                    <p key={text}>{text}</p>
                    {waits && <span className="coach__next" aria-hidden="true">{won ? "Build a deck" : "Tap to go on"} ▸</span>}
                </div>
            </div>
        </>
    );
}
