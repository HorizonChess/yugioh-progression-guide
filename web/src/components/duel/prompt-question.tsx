"use client";

import type { ReactNode } from "react";
import { loneMust, type DuelPrompt, type DuelView, type PromptCard, type Zone } from "@ygo/shared";
import { byUid, targetsInWords } from "./duel-words";
import { NameDeclare } from "./NameDeclare";
import { option, type Sheet } from "./sheets";
import type { useDuel } from "./useDuel";

export const ON_BOARD: Zone[] = ["hand", "monster", "spell", "field", "pendulum"];

/** What the engine is asking, as a sheet; null where the board itself is the question. */
export function promptQuestion({ prompt, view, duel, name, sheet, listPick, picked, setPicked, choosing, setChoosing, dropHeld, togglePick, boardPick, quietPlace, promptKey }: {
    prompt: DuelPrompt;
    view: DuelView;
    duel: ReturnType<typeof useDuel>;
    name: (code: number) => string;
    sheet: Sheet;
    listPick: (list: PromptCard[], selected: number[], onTap: (id: number) => void, ordered?: boolean) => ReactNode;
    picked: number[];
    setPicked: (next: (picked: number[]) => number[]) => void;
    choosing: boolean;
    setChoosing: (choosing: boolean) => void;
    /** Puts the card you picked up back down. */
    dropHeld: () => void;
    togglePick: (id: number, max: number, min: number) => void;
    boardPick: boolean;
    quietPlace: boolean;
    promptKey: string;
}): ReactNode {
    const answer = duel.answer;
    // Taking back the move being set up (its zone, position or Tributes), when the question allows it.
    const backOption = (p: { back?: boolean }) => p.back && option("Back", () => duel.back(), { quiet: true });
    // The card that's asking, when one is: the chain link being activated or resolved.
    const askingLink = view.chain[view.chain.length - 1];
    const askedBy = askingLink ? { code: askingLink.code, text: `For ${name(askingLink.code)}` } : {};
    let question: ReactNode = null;
    switch (prompt.kind) {
        case "actions":
            // Nothing on screen: glowing cards can be used, and the phase bar moves the turn on.
            break;
        case "chain": {
            const last = view.chain[view.chain.length - 1];
            // First a plain yes or no. "Yes": the cards you can use now glow, and you pick one up like
            // on your own turn (its details a tap away). Forced effects (several that must happen at
            // once) skip the yes or no: only their order is yours.
            // On top of a card of your own (your rival let it be): another card of yours can join the chain.
            // One effect that must happen, with cards you could use before it (seen only when you
            // asked to be stopped at every chance, or in a Draw or Standby Phase when asked then): say which one it is, and that the rest can wait.
            const musts = [...new Set(prompt.options.filter((o) => o.must).map((o) => name(o.code)))];
            const lone = loneMust(prompt) !== null, extras = prompt.forced && prompt.options.some((o) => !o.must);
            const taught = prompt.forced && !musts.length; // (the tutorial: one card of yours to answer with, and Yugi says which)
            const forcedHint = taught ? "Tap the glowing card" : lone ? "Tap it to go on, or use another glowing card first"
                : extras ? `${musts.join(" and ")} can't be skipped; the one you pick first resolves last. Your other glowing cards are optional`
                : "None can be skipped; the one you pick first resolves last. Tap a glowing card";
            const title = prompt.forced && !taught ? (lone ? `${musts[0]}'s effect happens now` : "These all happen: which goes on the chain first?") : !last ? (prompt.ask ?? "Activate a card?") : last.side === "me" ? "Chain another card?" : `Respond to ${name(last.code)}?`;
            const aimed = last?.targets?.length ? targetsInWords(view, last.targets, name, view.opp.name) : "";
            const said = last ? `${last.side === "me" ? "You" : view.opp.name} activated it as chain link ${view.chain.length}${aimed ? `, targeting ${aimed}` : ""}.` : undefined;
            // One of your cards' optional triggers (Black Luster Soldier's second attack): asked as
            // that card's effect, whatever else is on the chain; yes uses it.
            const trigger = prompt.trigger !== undefined ? prompt.options.find((o) => o.id === prompt.trigger) : undefined;
            if (!choosing && !prompt.forced && trigger) {
                question = sheet(`Use ${name(trigger.code)}'s effect${trigger.text ? `: ${trigger.text}` : ""}?`, (
                    <div className="df-sheet__options df-sheet__options--row">
                        {option("Yes", () => (prompt.options.length > 1 ? setChoosing(true) : answer({ kind: "choice", id: trigger.id })))}
                        {prompt.pass !== null && option("No", () => answer({ kind: "choice", id: prompt.pass! }), { quiet: true })}
                    </div>
                ), { text: last ? `${last.side === "me" ? "You" : view.opp.name} activated ${name(last.code)} first${aimed ? `, targeting ${aimed}` : ""}.` : undefined, code: trigger.code });
                break;
            }
            if (!choosing && !prompt.forced) {
                question = sheet(title, (
                    <div className="df-sheet__options df-sheet__options--row">
                        {option("Yes", () => setChoosing(true))}
                        {prompt.pass !== null && option("No", () => answer({ kind: "choice", id: prompt.pass! }), { quiet: true })}
                    </div>
                ), { text: said, code: last?.code });
                break;
            }
            // Cards that can't be tapped where they lie (in a Graveyard, banished, in a Deck): buttons.
            const seen = new Set<string>(), shown = byUid(view);
            const offBoard = prompt.options.filter((o) => {
                if (o.uid && ON_BOARD.includes(o.where) && shown.has(o.uid)) return false;
                const k = `${o.code}:${o.text ?? ""}:${o.where}`;
                return seen.has(k) ? false : (seen.add(k), true);
            });
            question = sheet(title, (
                <div className="df-sheet__bar">
                    <span>{prompt.forced ? forcedHint : "Tap a glowing card to use it"}</span>
                    {offBoard.map((o) => option(name(o.code), () => answer({ kind: "choice", id: o.id }), { note: o.text }))}
                    {!prompt.forced && option("Back", () => (dropHeld(), setChoosing(false)), { quiet: true })}
                </div>
            ), { compact: true });
            break;
        }
        case "cards": {
            const ready = picked.length >= prompt.min && picked.length <= prompt.max;
            const confirm = !prompt.step && !(prompt.max === 1 && prompt.min === 1) && option(`Confirm (${picked.length}/${prompt.max})`, () => answer({ kind: "many", ids: picked }), { disabled: !ready });
            const finish = prompt.step?.canFinish && option("Done", () => answer({ kind: "done" }));
            const cancel = prompt.cancel ? option("Cancel", () => answer({ kind: "cancel" }), { quiet: true }) : backOption(prompt);
            const asking = !prompt.tribute ? askingLink : undefined;
            const about = asking ? askedBy : {};
            question = boardPick && prompt.attack ? null : boardPick
                ? sheet(prompt.title, <div className="df-sheet__bar"><span>{asking ? `For ${name(asking.code)}: tap` : "Tap"} the glowing cards{prompt.sum ? ` (total ${prompt.sum})` : ""}</span>{confirm}{finish}{cancel}</div>, { compact: true })
                : sheet(prompt.title, <>{listPick(prompt.cards, prompt.step ? prompt.step.chosen.map((c) => c.id) : picked, (id) => togglePick(id, prompt.max, prompt.min), prompt.ordered)}<div className="df-sheet__options df-sheet__options--row">{confirm}{finish}{cancel}</div></>, about);
            break;
        }
        case "yesno":
            question = sheet(prompt.title, <div className="df-sheet__options df-sheet__options--row">{option("Yes", () => answer({ kind: "choice", id: 1 }))}{option("No", () => answer({ kind: "choice", id: 0 }), { quiet: true })}</div>, prompt.code ? { code: prompt.code } : askedBy);
            break;
        case "option":
        case "number":
            question = sheet(prompt.title, <div className="df-sheet__options">{prompt.options.map((o) => option("text" in o ? o.text : o.label, () => answer({ kind: "choice", id: o.id })))}</div>, askedBy);
            break;
        case "position":
            question = sheet(`${name(prompt.code)}: which position?`, <div className="df-sheet__options">{prompt.options.map((o) => option(o.label, () => answer({ kind: "choice", id: o.id })))}{backOption(prompt)}</div>, { code: prompt.code });
            break;
        case "declare":
            question = sheet(prompt.title, <>
                <div className="df-sheet__chips">{prompt.options.map((o) => (
                    <button key={o.id} type="button" className={`df-chip ${picked.includes(o.id) ? "is-on" : ""}`} onClick={() => setPicked((p) => (p.includes(o.id) ? p.filter((x) => x !== o.id) : p.length < prompt.count ? [...p, o.id] : p))}>{o.label}</button>
                ))}</div>
                <div className="df-sheet__options">{option("Declare", () => answer({ kind: "many", ids: picked }), { disabled: picked.length !== prompt.count })}</div>
            </>, askedBy);
            break;
        case "place": {
            // The zones glow, and a tap on one puts the card there. For one zone that's all
            // (see quietPlace); several zones, or zones to disable, keep a bar with the count.
            if (quietPlace) break;
            question = sheet(prompt.title, (
                <div className="df-sheet__bar">
                    <span>Tap a glowing zone</span>
                    {prompt.count > 1 && option(`Confirm (${picked.length}/${prompt.count})`, () => answer({ kind: "many", ids: picked }), { disabled: picked.length !== prompt.count })}
                    {backOption(prompt)}
                </div>
            ), { compact: true });
            break;
        }
        case "card-name":
            // Typed, then picked from the matches. For Question the rival's Graveyard is shut: say so.
            question = sheet(prompt.title, <NameDeclare key={promptKey} only={prompt.only} disabled={duel.answered} onDeclare={(text, code) => answer({ kind: "name", name: text, ...(code ? { code } : {}) })} />, {
                code: askingLink?.code,
                text: view.opp.graveHidden ? `For ${name(askingLink?.code ?? 0)}: name the first monster in ${view.opp.name}'s Graveyard (the one at the bottom). You can't look.` : askedBy.text,
            });
            break;
    }
    return question;
}
