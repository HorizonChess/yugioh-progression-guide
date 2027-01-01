"use client";

import MenuHead from "@/components/menu/MenuHead";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { PACKS_PER_SET_OPTIONS, RIVAL_IDS, duelistById } from "@ygo/shared";
import { faceStyle } from "@/components/duel/duelist-face";
import Dropdown from "@/components/ui/Dropdown";
import { alertRepoError, useProgression } from "@/context/ProgressionContext";
import { fetchAllSets, type CardSet } from "@/lib/api";
import { inviteLink, inviteRival } from "@/lib/duo-client";
import type { SeriesMode } from "@/lib/repo/types";

/** What each pack count means, so the choice reads without Yugi. */
const PACK_NOTE: Record<number, string> = { 12: "Tight: every pull counts", 24: "A full booster box", 30: "Generous: more to build with" };

/** One option of a choice: a small tablet with a title and what it means. */
function Choice({ on, onPick, title, note }: { on: boolean; onPick: () => void; title: ReactNode; note: string }) {
    return (
        <button type="button" className="setup__choice" aria-pressed={on} onClick={onPick}>
            <b>{title}</b>
            <small>{note}</small>
        </button>
    );
}

/**
 * Starting a run, from the menu: its name, solo or duo (members), where on the road it
 * starts and how many packs each set gives. Everything is already chosen the way a first
 * run should be, so Begin alone is enough; it goes straight onto the road. A duo run
 * shows its invite link first.
 */
export default function NewRunSetup({ onCancel }: { onCancel: () => void }) {
    const { seriesList, createSeries, repo } = useProgression();
    const router = useRouter();
    const remote = repo.kind === "remote";
    const [name, setName] = useState(() => (seriesList.length ? `Run ${seriesList.length + 1}` : "My first run"));
    const [mode, setMode] = useState<SeriesMode | "bot">("solo");
    /** The duelist to race, in a run against a bot. */
    const [duelist, setDuelist] = useState("joey");
    const [shadow, setShadow] = useState(false);
    const [rivalName, setRivalName] = useState("");
    const [skipAhead, setSkipAhead] = useState(false);
    const [startSetIndex, setStartSetIndex] = useState(0);
    const [packsPerSet, setPacksPerSet] = useState(24);
    const [sets, setSets] = useState<CardSet[]>([]);
    const [busy, setBusy] = useState(false);
    /** A duo run just made: its invite link, before going onto the road. */
    const [invite, setInvite] = useState<{ link: string; note: string } | null>(null);

    useEffect(() => {
        void fetchAllSets().then(setSets);
    }, []);

    const begin = async (e: FormEvent) => {
        e.preventDefault();
        if (!name.trim() || busy) return;
        setBusy(true);
        try {
            const id = await createSeries({ name: name.trim(), startSetIndex: skipAhead ? startSetIndex : 0, packsPerSet, mode: mode === "bot" ? "solo" : mode, ...(mode === "bot" ? { rival: duelist, ...(shadow ? { shadow } : {}) } : {}) });
            if (mode !== "duo") return router.push("/timeline");
            // The run exists either way; a name that doesn't work still leaves the link to share.
            let note = "Send your rival this invite link (copied):";
            if (rivalName.trim()) {
                note = await inviteRival(id, rivalName.trim()).then(
                    ({ invite }) => `${invite!.to} has been invited. Or share this link:`,
                    (error: unknown) => `${error instanceof Error ? error.message : "That invite didn't go through"}. Share this link instead:`,
                );
            }
            const { code } = await inviteRival(id);
            const link = inviteLink(code!);
            await navigator.clipboard?.writeText(link).catch(() => undefined);
            setInvite({ link, note });
        } catch (error) {
            alertRepoError(error);
        } finally {
            setBusy(false);
        }
    };

    if (invite) {
        return (
            <div className="setup">
                <MenuHead>Your duo run is ready</MenuHead>
                <div role="status" className="slots__note">
                    <p>{invite.note}</p>
                    <input readOnly value={invite.link} onFocus={(e) => e.target.select()} aria-label="Invite link" className="slots__field" />
                </div>
                <p className="setup__hint">You can open your packs while you wait. The duel starts once your rival has opened theirs.</p>
                <div className="slots__actions">
                    <button type="button" className="slots__create" onClick={() => router.push("/timeline")}>Onto the road ›</button>
                </div>
            </div>
        );
    }

    return (
        <form onSubmit={begin} className="setup">
            <MenuHead>New run</MenuHead>

            <label className="slots__label" htmlFor="run-name">Name</label>
            <input id="run-name" type="text" value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} placeholder="Name your run" className="slots__field" maxLength={40} />

            {remote && (
                <>
                    <span className="slots__label" id="setup-mode">Who&apos;s playing</span>
                    <div className="setup__choices setup__choices--3" role="group" aria-labelledby="setup-mode">
                        <Choice on={mode === "solo"} onPick={() => setMode("solo")} title="Solo" note="You against the sets" />
                        <Choice on={mode === "bot"} onPick={() => setMode("bot")} title="Bot rival" note="They open packs and build decks too" />
                        <Choice on={mode === "duo"} onPick={() => setMode("duo")} title="Duo" note="Race a rival through history" />
                    </div>
                    {mode === "bot" && (
                        <>
                            <span className="slots__label" id="setup-rival">Your rival</span>
                            <div className="setup__rivals" role="group" aria-labelledby="setup-rival">
                                {RIVAL_IDS.flatMap((id) => duelistById(id) ?? []).map((d) => (
                                    <button key={d.id} type="button" className="setup__rival" aria-pressed={duelist === d.id} aria-label={`${d.name}, rated ${d.rating}`} title={d.name} onClick={() => setDuelist(d.id)}>
                                        <span style={faceStyle(d)} />
                                        <b>{d.name}</b>
                                        <small>{d.rating}</small>
                                    </button>
                                ))}
                            </div>
                            <p className="setup__hint" aria-live="polite"><b>{duelistById(duelist)?.name}</b> opens as many packs as you, builds decks from them, and learns from yours. The rating is how well they duel.</p>
                            <span className="slots__label" id="setup-shadow">How they duel</span>
                            <div className="setup__choices" role="group" aria-labelledby="setup-shadow">
                                <Choice on={!shadow} onPick={() => setShadow(false)} title="Fair match" note="By the same rules as you" />
                                <Choice on={shadow} onPick={() => setShadow(true)} title="Shadow match" note="At their best, and each has a secret" />
                            </div>
                        </>
                    )}
                    {mode === "duo" && (
                        <>
                            <label className="slots__label" htmlFor="rival-name">Rival&apos;s duelist name (optional)</label>
                            <input id="rival-name" type="text" value={rivalName} onChange={(e) => setRivalName(e.target.value)} placeholder="Or share a link after you begin" className="slots__field" />
                        </>
                    )}
                </>
            )}

            <span className="slots__label" id="setup-start">Where the road starts</span>
            <div className="setup__choices" role="group" aria-labelledby="setup-start">
                <Choice on={!skipAhead} onPick={() => setSkipAhead(false)} title="The beginning" note={sets[0] ? `${sets[0].set_name}, ${sets[0].tcg_date?.slice(0, 4)}` : "The very first set"} />
                <Choice on={skipAhead} onPick={() => setSkipAhead(true)} title="Skip ahead" note="Start at a later set" />
            </div>
            {skipAhead && (
                <Dropdown
                    label="Starting set" value={startSetIndex} onChange={setStartSetIndex} className="slots__field setup__sets"
                    options={sets.map((set, idx) => ({ value: idx, label: `${idx + 1}. ${set.set_name}`, ...(set.tcg_date ? { hint: set.tcg_date.slice(0, 4) } : {}) }))}
                />
            )}

            <span className="slots__label" id="setup-packs">Packs you open each set</span>
            <div className="setup__choices setup__choices--3" role="group" aria-labelledby="setup-packs">
                {PACKS_PER_SET_OPTIONS.map((n) => (
                    <Choice key={n} on={packsPerSet === n} onPick={() => setPacksPerSet(n)} title={n} note={PACK_NOTE[n] ?? "packs"} />
                ))}
            </div>

            {!remote && <p className="setup__hint">You&apos;re playing as a guest: this run stays on this device. Sign in later and you can move it into an account. (Runs against a bot rival, or a friend, need one.)</p>}

            <div className="slots__actions">
                <button type="button" onClick={onCancel} className="slots__quiet">Cancel</button>
                <button type="submit" data-guide="begin" className="slots__create setup__begin" disabled={!name.trim() || busy}>{busy ? "Starting…" : "Begin ›"}</button>
            </div>
        </form>
    );
}
