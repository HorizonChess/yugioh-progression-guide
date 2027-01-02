"use client";

import type { Side } from "@ygo/shared";
import { musicOn, setMusicOn, soundOn } from "@/components/packs/stage/fx";
import { DUEL_ASKS, DUEL_MATS, setDuelPrefs, type useDuelPrefs } from "./duel-prefs";
import { clearRecorder, recorderLog, recorderText } from "./recorder";
import { option, type Sheet } from "./sheets";
import type { useDuel } from "./useDuel";

/** A line of the duel log, worded when it's drawn. */
export interface LogLine { key: number; say: (name: (code: number) => string) => string; side?: Side; /** One of Yugi's bent draws: it has the small "i". */ fated?: boolean }

export function DuelLogLine({ line, name, onFated }: { line: LogLine; name: (code: number) => string; onFated: () => void }) {
    return (
        <li className={line.side ? `is-${line.side}` : ""}>
            {line.say(name)}
            {line.fated && <button type="button" className="df-log__i" onClick={onFated} aria-label="About this draw">i</button>}
        </li>
    );
}

/** The duel menu's sheets: the menu itself, "What happened" and the surrender question. */
export function duelMenuSheet({ duelMenu, setDuelMenu, counts, sheet, state, duel, prefs, music, isPhone, recording, log, logShut, name, onFated, onReport }: {
    duelMenu: "open" | "surrender" | "log";
    setDuelMenu: (menu: "closed" | "open" | "surrender" | "log") => void;
    /** The result is booked on the run. */
    counts: boolean;
    sheet: Sheet;
    state: NonNullable<ReturnType<typeof useDuel>["state"]>;
    duel: ReturnType<typeof useDuel>;
    prefs: ReturnType<typeof useDuelPrefs>;
    music: boolean;
    isPhone: boolean;
    recording: boolean;
    log: LogLine[];
    logShut: boolean;
    onFated: () => void;
    onReport: () => void;
    name: (code: number) => string;
}) {
    if (duelMenu === "surrender") {
        return sheet("Surrender this duel?", <div className="df-sheet__options df-sheet__options--confirm">{option("Surrender", () => (setDuelMenu("closed"), duel.concede()))}{option("Keep dueling", () => setDuelMenu("closed"), { quiet: true })}</div>, { text: `${state.rival.name} ${state.match && state.match.games > 1 ? `takes game ${state.match.game} of the match` : "wins the duel"}. ${counts ? "It counts for your run." : "It's only practice."}`, onSwipe: () => setDuelMenu("closed") });
    } else if (duelMenu === "log") {
        // Phones have no room for the log beside the board: it's here, the latest first.
        return sheet("What happened", <>
            {logShut ? <p className="df-sheet__text">Closed while Question is being resolved: its answer is in here.</p>
                : <ol className="df-log__list df-log__list--sheet" onPointerDown={(e) => e.stopPropagation() /* scrolls; doesn't drag the sheet */}>{[...log].reverse().map((l) => <DuelLogLine key={l.key} line={l} name={name} onFated={onFated} />)}</ol>}
            <div className="df-sheet__options">{option("Back to the duel", () => setDuelMenu("closed"), { quiet: true })}</div>
        </>, { onSwipe: () => setDuelMenu("closed") });
    } else if (duelMenu === "open") {
        return sheet("Duel menu", <div className="df-sheet__options">
            {option(prefs.sound ? "Sound: on" : "Sound: off", () => setDuelPrefs({ sound: !prefs.sound }), { note: "The duel's sound effects" })}
            {/* (With all sound off in the menu's Options there's no music to switch.) */}
            {soundOn() && option(music ? "Music: on" : "Music: off", () => setMusicOn(!musicOn()), { note: "Music in the background" })}
            {/* When to be asked to respond: each tap steps to the next setting. */}
            {(() => {
                const at = Math.max(0, DUEL_ASKS.findIndex((a) => a.id === prefs.chain));
                return option(`Ask me to respond: ${DUEL_ASKS[at]!.name}`, () => setDuelPrefs({ chain: DUEL_ASKS[(at + 1) % DUEL_ASKS.length]!.id }), { note: `${DUEL_ASKS[at]!.note}. Tap for the next` });
            })()}
            {/* The mat's look: each tap steps to the next, and the board behind the menu changes at once. */}
            {(() => {
                const at = Math.max(0, DUEL_MATS.findIndex((m) => m.id === prefs.mat));
                return option(`Mat: ${DUEL_MATS[at]!.name}`, () => setDuelPrefs({ mat: DUEL_MATS[(at + 1) % DUEL_MATS.length]!.id }), { note: `${DUEL_MATS[at]!.note}. Tap for the next` });
            })()}
            {isPhone && option("What happened", () => setDuelMenu("log"), { note: "The duel so far, move by move" })}
            {/* Against a rival, stopping without a winner takes both players. */}
            {!state.rival.bot && (state.callOff === "asked"
                ? option("Take back your request", () => (setDuelMenu("closed"), duel.callOff(false)), { note: `You asked to call the duel off; ${state.rival.name} hasn't answered` })
                : option("Call the duel off", () => (setDuelMenu("closed"), duel.callOff(true)), { note: `Nobody wins and nothing is recorded, if ${state.rival.name} agrees` }))}
            {option("Report a bug", () => (setDuelMenu("closed"), onReport()), { note: "Sends this duel with it, so it can be replayed" })}
            {recording && option(`Copy the recorder log (${recorderLog().incidents.length})`, () => void navigator.clipboard?.writeText(recorderText()), { note: "Cards that moved, vanished or were drawn twice, for a bug report" })}
            {recording && recorderLog().incidents.length > 0 && option("Clear the recorder log", () => (clearRecorder(), setDuelMenu("closed")), { quiet: true })}
            {option("Surrender", () => setDuelMenu("surrender"))}
            {option("Back to the duel", () => setDuelMenu("closed"), { quiet: true })}
        </div>, { onSwipe: () => setDuelMenu("closed") });
    }
}
