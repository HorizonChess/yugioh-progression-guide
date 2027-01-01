"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { duelistById } from "@ygo/shared";
import { sprite } from "@/components/duel/duelist-face";
import { Sfx } from "@/components/packs/stage/fx";
import { guide, serverState } from "@/lib/guide/store";
import { markHeard } from "@/lib/rival-lines";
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
 * A bot rival's words being said: he waits until Yugi is done and the screen is ready (`after`), then they're typed out, letter by
 * letter. A tap finishes the line, another sends him off.
 *
 * `once`: what the line belongs to (this run's next match): said one time, however often the screen is opened. `stays`: he stands
 * there until he's sent off, instead of leaving once the line is read.
 */
function useSpeech(says: string, { once, stays = false, after = 700 }: { once?: string; stays?: boolean; after?: number }) {
    const yugi = !!useSyncExternalStore(guide.subscribe, guide.state, serverState).line;
    const [stage, setStage] = useState<"waiting" | "on" | "gone">(() => (wasSaid(once) ? "gone" : "waiting"));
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
            markHeard(says);
            try {
                if (once) localStorage.setItem(SAID_KEY, once);
            } catch {
                // (Storage is blocked: he may say it again.)
            }
        }, after);
        return () => clearTimeout(t);
    }, [stage, yugi, once, after, says]);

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

    return { on, stage, typed, leave: () => setStage("gone"), tap: () => (done ? setStage("gone") : setTyped(says.length)) };
}

type Speech = ReturnType<typeof useSpeech>;
/** His words on their stone tablet. */
function Tablet({ name, says, speech: { on, typed, tap } }: { name: string; says: string; speech: Speech }) {
    return (
        <button type="button" className="guide__tablet" onClick={tap} tabIndex={on ? 0 : -1}>
            <span className="guide__plate">{name}</span>
            {on && <span className="sr-only" role="note">{says}</span>}
            <span className="guide__text" aria-hidden="true">{says.slice(0, typed)}<span className="guide__rest">{says.slice(typed)}</span></span>
        </button>
    );
}
const stone = { "--guide-stone": `url('${STONE}')` } as React.CSSProperties;

/** A run's bot rival, in person: he steps in from the right edge, across from Yugi (GuideSprite), with his words beside him. */
export default function RivalSprite({ duelist, says, stays = false, ...how }: { duelist: string; says: string; once?: string; stays?: boolean; after?: number }) {
    const who = duelistById(duelist);
    const speech = useSpeech(says, { stays, ...how });
    if (!who) return null;
    return (
        <div className={`guide guide--rival ${stays ? "guide--low" : ""} ${speech.on ? "guide--on" : ""}`} aria-hidden={!speech.on} style={stone}>
            <button type="button" className="guide__yugi" onClick={speech.leave} tabIndex={speech.on ? 0 : -1} aria-label={`Send ${who.name} off`}>
                <img src={sprite(who)} alt="" />
            </button>
            <div className="guide__col"><Tablet name={who.name} says={says} speech={speech} /></div>
        </div>
    );
}

/**
 * The same on a phone's board, where there's no room to step in over it: he stands in the board itself (RivalFigure, beside the pack),
 * and his words take the place of what's under them (`children`), which comes back once he's done. The place is as tall as his
 * words from the start, so nothing moves.
 */
export function RivalWords({ duelist, says, once, children }: { duelist: string; says: string; once?: string; children: React.ReactNode }) {
    const who = duelistById(duelist);
    const speech = useSpeech(says, { once });
    // (Said before this visit: nothing to keep room for.)
    const [quiet] = useState(speech.stage === "gone");
    if (!who || quiet) return children;
    return (
        <div className={`rival-words ${speech.stage === "gone" ? "is-done" : ""} ${speech.on ? "is-on" : ""}`} style={stone}>
            <div className="rival-words__under">{children}</div>
            <div className="rival-words__said" aria-hidden={!speech.on}><Tablet name={who.name} says={says} speech={speech} /></div>
        </div>
    );
}
export function RivalFigure({ duelist }: { duelist: string }) {
    const who = duelistById(duelist);
    return who ? <img className="rival-figure" src={sprite(who)} alt={who.name} /> : null;
}
