"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { duelistById } from "@ygo/shared";
import { sprite } from "@/components/duel/duelist-face";
import { Sfx } from "@/components/packs/stage/fx";
import { guide, serverState } from "@/lib/guide/store";
import { asset } from "@/lib/utils";

const STONE = asset("/ui/stone_texture.webp");
const TYPE_MS = 22;
const readMs = (text: string) => 3200 + text.length * 35;
const SAID_KEY = "ygo-rival-said";

/** Whether this was said already on this device, for `once` (a storage that's blocked: no). */
const wasSaid = (once?: string) => {
    try {
        return !!once && localStorage.getItem(SAID_KEY) === once;
    } catch {
        return false;
    }
};

/**
 * A run's bot rival, in person: he steps in from the right edge, across from Yugi (GuideSprite), with his words typed into a stone
 * tablet of the same make. Tap it to finish the line, again to send him off. He never talks over Yugi: he waits until Yugi is done.
 *
 * `once`: what the line belongs to (this run's next match): said one time, however often the screen is opened. `stays`: he stands
 * there until he's sent off, instead of leaving once the line is read. `after`: how long the screen needs before he comes.
 */
export default function RivalSprite({ duelist, says, once, stays = false, after = 700 }: { duelist: string; says: string; once?: string; stays?: boolean; after?: number }) {
    const who = duelistById(duelist);
    const yugi = !!useSyncExternalStore(guide.subscribe, guide.state, serverState).line;
    const [stage, setStage] = useState<"waiting" | "on" | "gone">("waiting");
    const [typed, setTyped] = useState(0);
    const [line, setLine] = useState(says);
    if (line !== says) {
        setLine(says);
        setTyped(0);
        setStage("waiting");
    }
    const on = stage === "on", done = typed >= says.length;

    useEffect(() => {
        if (stage !== "waiting" || yugi || wasSaid(once)) return;
        const t = setTimeout(() => {
            setStage("on");
            try {
                if (once) localStorage.setItem(SAID_KEY, once);
            } catch {
                // (Storage is blocked: he may say it again.)
            }
        }, after);
        return () => clearTimeout(t);
    }, [stage, yugi, once, after]);

    useEffect(() => {
        if (!on) return;
        if (done) {
            if (stays) return;
            const t = setTimeout(() => setStage("gone"), readMs(says));
            return () => clearTimeout(t);
        }
        const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        const t = setTimeout(() => {
            if (reduced) return setTyped(says.length);
            if (typed % 3 === 0 && says[typed] !== " ") Sfx.key();
            setTyped(typed + 1);
        }, typed === 0 ? 550 : TYPE_MS);
        return () => clearTimeout(t);
    }, [on, done, typed, says, stays]);

    if (!who) return null;
    return (
        <div className={`guide guide--rival ${stays ? "guide--low" : ""} ${on ? "guide--on" : ""}`} aria-hidden={!on} style={{ "--guide-stone": `url('${STONE}')` } as React.CSSProperties}>
            <button type="button" className="guide__yugi" onClick={() => setStage("gone")} tabIndex={on ? 0 : -1} aria-label={`Send ${who.name} off`}>
                <img src={sprite(who)} alt="" />
            </button>
            <div className="guide__col">
                <button type="button" className="guide__tablet" onClick={() => (done ? setStage("gone") : setTyped(says.length))} tabIndex={on ? 0 : -1}>
                    <span className="guide__plate">{who.name}</span>
                    {on && <span className="sr-only" role="note">{says}</span>}
                    <span className="guide__text" aria-hidden="true">{says.slice(0, typed)}<span className="guide__rest">{says.slice(typed)}</span></span>
                </button>
            </div>
        </div>
    );
}
