"use client";

import type { Side } from "@ygo/shared";
import { musicOn, setMusicOn, soundOn } from "@/components/packs/stage/fx";
import { DUEL_ASKS, DUEL_MATS, setDuelPrefs, type useDuelPrefs } from "./duel-prefs";
import { clearRecorder, recorderLog, recorderText } from "./recorder";
import { option, type Sheet } from "./sheets";
import type { useDuel } from "./useDuel";

/** A line of the duel log, worded when it's drawn. */
export interface LogLine { key: number; say: (name: (code: number) => string) => string; side?: Side }

/** The duel menu's sheets: the menu itself, "What happened" and the surrender question. */
export function duelMenuSheet({ duelMenu, setDuelMenu, sheet, state, duel, prefs, music, isPhone, recording, log, logShut, name }: {
    duelMenu: "open" | "surrender" | "log";
    setDuelMenu: (menu: "closed" | "open" | "surrender" | "log") => void;
    sheet: Sheet;
    state: NonNullable<ReturnType<typeof useDuel>["state"]>;
    duel: ReturnType<typeof useDuel>;
    prefs: ReturnType<typeof useDuelPrefs>;
    music: boolean;
    isPhone: boolean;
    recording: boolean;
    log: LogLine[];
    logShut: boolean;
    name: (code: number) => string;
}) {
    if (duelMenu === "surrender") {
        return sheet("Surrender this duel?", <div className="df-sheet__options">{option("Surrender", () => (setDuelMenu("closed"), duel.concede()))}{option("Keep dueling", () => setDuelMenu("closed"), { quiet: true })}</div>, { text: state.match && state.match.games > 1 ? `${state.rival.name} takes game ${state.match.game} of the match${state.rival.bot ? ". It's only practice." : ", which counts for the series."}` : state.rival.bot ? "It's only practice." : `${state.rival.name} wins the duel, and the result counts for the series.`, onSwipe: () => setDuelMenu("closed") });
    } else if (duelMenu === "log") {
        // Phones have no room for the log beside the board: it's here, the latest first.
        return sheet("What happened", <>
            {logShut ? <p className="df-sheet__text">Closed while Question is being resolved: its answer is in here.</p>
                : <ol className="df-log__list df-log__list--sheet" onPointerDown={(e) => e.stopPropagation() /* scrolls; doesn't drag the sheet */}>{[...log].reverse().map((l) => <li key={l.key} className={l.side ? `is-${l.side}` : ""}>{l.say(name)}</li>)}</ol>}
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
            {recording && option(`Copy the recorder log (${recorderLog().incidents.length})`, () => void navigator.clipboard?.writeText(recorderText()), { note: "Cards that moved, vanished or were drawn twice, for a bug report" })}
            {recording && recorderLog().incidents.length > 0 && option("Clear the recorder log", () => (clearRecorder(), setDuelMenu("closed")), { quiet: true })}
            {option("Surrender", () => setDuelMenu("surrender"))}
            {option("Back to the duel", () => setDuelMenu("closed"), { quiet: true })}
        </div>, { text: "Dueling in the app is experimental: if something looks wrong, tell us what happened.", onSwipe: () => setDuelMenu("closed") });
    }
}
