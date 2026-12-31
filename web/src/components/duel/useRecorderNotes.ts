"use client";

import { useEffect, useMemo, useState } from "react";
import type { DuelCardView, DuelPrompt, DuelView } from "@ygo/shared";
import { noteRecorder, recorderOn, useDuelRecorder } from "./recorder";
import type { useDuel } from "./useDuel";

/** Tells the recorder what the screen is doing, when it's switched on. Says whether it is. */
export function useRecorderNotes({ view, held, detail, effects, playing, prompt, promptKey, seq }: {
    view: DuelView | null;
    held: { card: DuelCardView; zone: string } | null;
    detail: number | null;
    effects: ReturnType<typeof useDuel>["effects"];
    playing: boolean;
    prompt: DuelPrompt | null;
    promptKey: string;
    seq: number | undefined;
}) {
    // The recorder (off unless switched on): cards that move, vanish or are drawn twice, with what led up to it.
    const [recording] = useState(recorderOn);
    // Cards meant to move where they are: the one held up (and, for a hand card, the hand making room),
    // one breaking, ones being dealt (hidden until their card lands).
    const recQuiet = useMemo(() => [...(held ? [held.card.uid] : []), ...(held?.zone === "hand" && view ? view.me.hand.map((c) => c.uid) : []), ...effects.destroying, ...effects.dealing], [held, view, effects.destroying, effects.dealing]);
    useDuelRecorder(recording, view, recQuiet);
    useEffect(() => {
        if (recording) noteRecorder("question", prompt ? { seq, kind: prompt.kind } : null);
    }, [recording, promptKey]); // eslint-disable-line react-hooks/exhaustive-deps -- noted per question
    useEffect(() => {
        if (recording) noteRecorder("held", held ? { uid: held.card.uid, zone: held.zone } : null);
    }, [recording, held]);
    useEffect(() => {
        if (recording) noteRecorder("detail", detail);
    }, [recording, detail]);
    useEffect(() => {
        if (recording) noteRecorder("dealing", effects.dealing);
    }, [recording, effects.dealing]);
    useEffect(() => {
        if (recording) noteRecorder("playing", playing);
    }, [recording, playing]);
    return recording;
}
