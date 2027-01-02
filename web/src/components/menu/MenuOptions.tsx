"use client";

import { useState } from "react";
import Link from "next/link";
import { useProgression } from "@/context/ProgressionContext";
import { keysOn, musicOn, setKeysOn, setMusicOn, setSoundOn, soundOn } from "@/components/packs/stage/fx";
import { openBugReport } from "@/lib/bug-report";
import { mistMoves, setMistMoves } from "@/lib/shadow-mist";
import { replayWelcome } from "@/lib/guide/welcome";
import MenuHead from "@/components/menu/MenuHead";

/** One switch: a label and note on the left, a gold-rimmed toggle on the right. */
function Toggle({ label, note, on, disabled, onChange }: { label: string; note: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
    return (
        <label className={`menu-option ${disabled ? "menu-option--disabled" : ""}`}>
            <span>
                <b>{label}</b>
                <small>{note}</small>
            </span>
            <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
            <i aria-hidden="true" />
        </label>
    );
}

/** The menu's Options: sound, the guide and the mist, remembered on this device. */
export default function MenuOptions() {
    const { isGuideVisible, setGuideVisible } = useProgression();
    // Only shown after a tap in the menu, never in the static render, so storage can be read straight away.
    const [sound, setSound] = useState(soundOn);
    const [music, setMusic] = useState(musicOn);
    const [keys, setKeys] = useState(keysOn);
    const [mist, setMist] = useState(mistMoves);
    const [replayed, setReplayed] = useState(false);

    return (
        <div className="menu-options">
            <MenuHead>Options</MenuHead>
            <Toggle label="Sound" note="Pack opening and every other sound" on={sound} onChange={(on) => { setSoundOn(on); setSound(on); }} />
            <Toggle label="Music" note="Music in the background, its own in the arena and in duels" on={sound && music} disabled={!sound} onChange={(on) => { setMusicOn(on); setMusic(on); }} />
            <Toggle label="Yugi's typewriter" note="Keys clacking as his words type out" on={sound && keys} disabled={!sound} onChange={(on) => { setKeysOn(on); setKeys(on); }} />
            <Toggle label="Yugi, the guide" note="Tips on sets and cards, and words on your pulls and duels" on={isGuideVisible} onChange={setGuideVisible} />
            <Toggle label="Moving mist" note="The shadow mist drifts on the campaign of a shadow match; off, it stays still" on={mist} onChange={(on) => { setMistMoves(on); setMist(on); }} />
            <div className="menu-option menu-option--action">
                <span>
                    <b>Learn to play</b>
                    <small>A first duel with Yugi&apos;s help, then building a deck</small>
                </span>
                <Link href="/tutorial" className="ps-btn">Start</Link>
            </div>
            <div className={`menu-option menu-option--action ${!isGuideVisible ? "menu-option--disabled" : ""}`}>
                <span>
                    <b>Yugi&apos;s welcome</b>
                    <small>{replayed ? "He'll welcome you again on each screen, starting here." : "Hear his welcome and tour of the game again"}</small>
                </span>
                <button type="button" className="ps-btn" disabled={!isGuideVisible || replayed} onClick={() => { replayWelcome(); setReplayed(true); }}>
                    {replayed ? "Done" : "Replay"}
                </button>
            </div>
            <div className="menu-option menu-option--action">
                <span>
                    <b>Report a bug</b>
                    <small>Anything broken or odd; a picture helps</small>
                </span>
                <button type="button" className="ps-btn" onClick={() => openBugReport()}>Report</button>
            </div>
        </div>
    );
}
