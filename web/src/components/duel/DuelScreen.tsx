"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { clearDuelPushes } from "@/lib/push-client";
import { LayoutGroup, AnimatePresence, motion } from "framer-motion";
import DuelResult from "./DuelResult";
import { zoneKey, type ActionVerb, type DuelCardView, type DuelEvent, type DuelPrompt, type DuelView, type Phase, type PlaceZone, type Side, type Zone } from "@ygo/shared";
import { CardCloseUp, CardPlate } from "@/components/card/CardPlate";
import { printedIn, type StageCard } from "@/components/packs/stage/plate";
import { useIsUpright } from "@/lib/useIsPhone";
import { rpsSeenKey } from "./PreGame";
import RpsShowdown from "./RpsShowdown";

import { DesktopBoard, PhoneBoard } from "./Boards";
import FieldScene, { fieldCode, sceneImage } from "./FieldScene";
import { useScenes } from "./useScenes";
import { cardImage, type CardMarks, type Pose } from "./parts";
import { useDuelPrefs } from "./duel-prefs";
import { asset } from "@/lib/utils";
import { sfx } from "./sfx";
import { musicPlays, onSoundChange } from "@/components/packs/stage/fx";
import { useDuel, type LocalGame } from "./useDuel";
import { noteEvent } from "./recorder";
import { DuelBanner } from "./DuelBanner";
import { DuelLogLine, duelMenuSheet, type LogLine } from "./duel-menu";
import { openBugReport } from "@/lib/bug-report";
import HeartVideo from "./HeartVideo";
import { codesOf, describe } from "./duel-words";
import { ON_BOARD, promptQuestion } from "./prompt-question";
import { STEADY, SteadyQuestion, listPickMaker, option, sheetMaker } from "./sheets";
import { useDuelCards } from "./useDuelCards";
import { useRecorderNotes } from "./useRecorderNotes";
import TutorialCoach from "@/components/tutorial/TutorialCoach";
import "./duel-field.css";
import "./duel-mats.css";

/** The art the mats' looks use, handed to their CSS through asset() (which knows the base path). */
const MAT_ART = { "--mat-stone": `url('${asset("/ui/record-match/stone.webp")}')`, "--mat-eye": `url('${asset("/ui/millennium-eye.webp")}')` } as React.CSSProperties;

const PHASES: Phase[] = ["DP", "SP", "M1", "BP", "M2", "EP"];
const PHASE_NAME: Record<Phase, string> = { DP: "Draw", SP: "Standby", M1: "Main 1", BP: "Battle", M2: "Main 2", EP: "End" };
const VERB: Record<ActionVerb, string> = {
    summon: "Normal Summon", special: "Special Summon", set: "Set", "set-spell": "Set", reposition: "Change battle position",
    activate: "Activate", attack: "Attack", "attack-direct": "Attack",
};

type Action = Extract<DuelPrompt, { kind: "actions" }>["actions"][number];
/** Verbs that put a card from the hand onto the field. */
const PLACES: ReadonlySet<ActionVerb> = new Set(["summon", "special", "set", "set-spell", "activate"]);

export default function DuelScreen({ duelId, counts, speaks, local, prize, onLeave, onNext }: {
    duelId: string;
    /** The deck won by winning this match (Bots Arena: the duelist's own, as `id:era`), told on the result if it's new. */
    prize?: string;
    /** The result is booked on the run (a duo rival's match, or a bot rival's). */
    counts?: boolean;
    /** The run's bot rival, who has a word to say as a game ends. */
    speaks?: { duelist: string; run: string; set: string };
    /** A practice game against the bot, played on this device. */
    local?: LocalGame;
    /** Leaving once it's all over, with how it went (null: nothing was recorded). */
    onLeave: (result: "win" | "loss" | "draw" | null) => void;
    /** On to the next game of the match (its duel id). */
    onNext?: (duelId: string) => void;
}) {
    const isPhone = useIsUpright();
    // A log line is worded when it's drawn, so a card whose name arrives later (one an effect
    // shows from a hidden hand) gets named once it's known.
    const [log, setLog] = useState<LogLine[]>([]);
    const [video, setVideo] = useState(false);
    const playVideo = useCallback(() => setVideo(true), []), shutVideo = useCallback(() => setVideo(false), []);
    // Cards the view doesn't hold that events show (revealed from a hand or the Deck): their names are fetched too.
    const [shown, setShown] = useState<number[]>([]);
    const namesRef = useRef<(code: number) => string>(() => "a card");
    const onEvent = useCallback((e: DuelEvent, view: DuelView) => {
        noteEvent(e);
        if (e.k === "reveal" && e.codes.length) setShown((s) => [...new Set([...s, ...e.codes])]);
        if (e.k === "declare" && e.code) setShown((s) => [...new Set([...s, e.code!])]);
        if (!describe(e, view, namesRef.current)) return;
        const say = (name: (code: number) => string) => describe(e, view, name) ?? "";
        setLog((l) => [...l.slice(-199), { key: Math.random(), say, side: "side" in e ? (e.side ?? undefined) : undefined, fated: e.k === "draw" && e.fated }]);
    }, []);
    // Game 1's showdown may open the board (below): until it's known, the duel holds after the opening deal.
    const [holdOpening] = useState(() => typeof window !== "undefined" && !!duelId && !sessionStorage.getItem(rpsSeenKey(duelId)));
    const duel = useDuel(duelId, onEvent, local, holdOpening);
    const { state, view, prompt, effects } = duel;
    const cards = useDuelCards([...codesOf(view, prompt), ...shown]);
    // Tokens aren't in the card catalog: their names come with them, and are kept once seen (a
    // destroyed token leaves the field for good, but the log still names it).
    const tokenNames = useRef(new Map<number, string>());
    if (view) for (const side of [view.me, view.opp]) for (const c of [...side.monsters, ...side.spells]) if (c?.token) tokenNames.current.set(c.code, c.token);
    const name = useCallback((code: number) => (code ? (cards.get(code)?.name ?? tokenNames.current.get(code) ?? "a card") : "a Set card"), [cards]);
    useEffect(() => {
        namesRef.current = name;
    }, [name]);
    // The duel is open: its "your move" on this device has done its job.
    useEffect(() => {
        if (duelId && !local) void clearDuelPushes(duelId).catch(() => undefined);
    }, [duelId, local]);

    // What the player is looking at: the close-up (phones) or the detail panel (wide screens).
    const [closeUp, setCloseUp] = useState<StageCard | null>(null);
    const [detail, setDetail] = useState<number | null>(null);
    const look = (code: number) => {
        const c = cards.get(code);
        if (!c) return;
        if (isPhone) setCloseUp(printedIn(c, "", 0, "In this duel"));
        else setDetail(code);
    };

    /** The card of a list being chosen from that was tapped on a phone: it asks "Select" or "Details" (for the question `key`). */
    const [eyed, setEyed] = useState<{ key: string; id: number } | null>(null);
    /** The card you've picked up: it rises, its actions are offered, and where it could go shows. */
    const [queuedTap, setQueuedTap] = useState<{ card: DuelCardView; side: Side; zone: Zone } | null>(null);
    const [held, setHeld] = useState<{ card: DuelCardView; side: Side; zone: Zone; at: { x: number; y: number } } | null>(null);
    /** What you last chose to do with a card: a Set monster goes in sideways, so its zone's sideways frame lights. */
    const [placing, setPlacing] = useState<ActionVerb | null>(null);
    const [browse, setBrowse] = useState<{ title: string; cards: DuelCardView[] } | null>(null);
    const [picked, setPicked] = useState<number[]>([]);
    /** "Yes" to "Activate a card?": the cards you can use now glow; tap one to use it. */
    const [choosing, setChoosing] = useState(false);
    /** The duel menu (⋯): closed, open, or asking to confirm a surrender. */
    const [duelMenu, setDuelMenu] = useState<"closed" | "open" | "surrender" | "log">("closed");
    /** A short note about the card you tapped (why it can't attack), for a few seconds. */
    const [notice, setNotice] = useState<{ uid: string; text: string } | null>(null);
    /** The question you swiped away to look at the board (by its key): it waits in a tab. */
    const [tucked, setTucked] = useState<string | null>(null);
    useEffect(() => {
        if (!notice) return;
        const t = setTimeout(() => setNotice(null), 3500);
        return () => clearTimeout(t);
    }, [notice]);
    const prefs = useDuelPrefs();
    const music = useSyncExternalStore(onSoundChange, musicPlays, () => false);
    // A new question starts with nothing chosen. (A card you picked up stays up, inert, until the
    // next question takes its place, and through choosing its zone or its Tributes.)
    const promptKey = state ? `${state.seq}:${prompt?.kind ?? ""}` : "";
    const keepHeld = prompt?.kind === "place" || (prompt?.kind === "cards" && !!prompt.tribute);
    useEffect(() => {
         
        setPicked([]);
        setChoosing(false);
        if (!keepHeld) setHeld(null);
         
    }, [promptKey, keepHeld]);

    const answer = duel.answer;
    // One zone to pick for a card: the zones glow and that's the question, with no bar. A tap off
    // the zones (or on the card again) puts the card back down, where the engine allows it.
    const quietPlace = prompt?.kind === "place" && prompt.count === 1 && !prompt.disable;
    // Choosing what to attack is as plain: the targets glow, and a tap off them calls the attack off.
    const quietAttack = prompt?.kind === "cards" && !!prompt.attack;
    const unplace = () => {
        if (duel.answered) return false;
        if (quietPlace && prompt.back) duel.back();
        else if (quietAttack && prompt.cancel) answer({ kind: "cancel" });
        else return false;
        sfx.putDown();
        return true;
    };

    // A question for you gets a soft chime (the steady "your move" hint doesn't).
    const asking = prompt && prompt.kind !== "actions" ? promptKey : "";
    useEffect(() => {
        if (asking) sfx.ask();
    }, [asking]);

    // "Thinking…" only once the rival really takes a moment: a quick reply never flashes it.
    const waiting = !!state && !prompt && !duel.playing && !state.result;
    const [slow, setSlow] = useState(false);
    useEffect(() => {
        if (!waiting) return;
        const t = setTimeout(() => setSlow(true), 700);
        return () => {
            clearTimeout(t);
            setSlow(false);
        };
    }, [waiting]);

    // ---- which cards glow, and what a tap on one does ------------------------------------

    // Cards you can tap where they lie. Not the rival's hand: it's a row of backs you can't pick from,
    // so a pick there (Confiscation) is a list: their faces if a card showed them to you, backs if not.
    const boardPick = prompt?.kind === "cards" && prompt.cards.every((c) => c.uid && ON_BOARD.includes(c.where) && !(c.where === "hand" && c.side === "opp"));
    const pickById = useMemo(() => new Map(prompt?.kind === "cards" ? prompt.cards.map((c) => [c.uid ?? `#${c.id}`, c]) : []), [prompt]);
    const marks: CardMarks = useMemo(() => {
        const glow = new Set<string>();
        const chosen = new Set<string>();
        if (prompt?.kind === "actions") prompt.actions.forEach((a) => a.uid && glow.add(a.uid));
        if (prompt?.kind === "chain" && (choosing || prompt.forced)) prompt.options.forEach((o) => o.uid && glow.add(o.uid));
        if (prompt?.kind === "cards" && boardPick) {
            prompt.cards.forEach((c) => c.uid && glow.add(c.uid));
            prompt.cards.filter((c) => picked.includes(c.id)).forEach((c) => chosen.add(c.uid!));
            prompt.step?.chosen.forEach((c) => c.uid && chosen.add(c.uid));
        }
        // Zones a placement question offers. The Extra Monster Zones are one shared row, keyed as you see it.
        // A monster being Set goes in face-down Defense Position: its zone's sideways frame lights.
        const keyOf = (z: PlaceZone) => zoneKey(z.zone === "extra-monster" ? "me" : z.side, z.zone, z.index);
        const poseOf = (z: PlaceZone): Pose => ((z.zone === "monster" || z.zone === "extra-monster") && placing === "set" ? "side" : "up");
        const zones = new Map<string, Pose>(), chosenZones = new Set<string>();
        if (prompt?.kind === "place") {
            prompt.zones.forEach((z) => zones.set(keyOf(z), poseOf(z)));
            prompt.zones.filter((z) => picked.includes(z.id)).forEach((z) => chosenZones.add(keyOf(z)));
        }
        // A card held up from the hand: the free zones it could go to show, before anything is chosen.
        const preview = new Map<string, Pose>();
        if (held && held.zone === "hand" && view && prompt?.kind === "actions") {
            const data = cards.get(held.card.code);
            const monster = !!data?.type.includes("Monster");
            const verbs = new Set(prompt.actions.filter((a) => a.uid === held.card.uid).map((a) => a.verb));
            const free = (row: (DuelCardView | null)[], zone: "monster" | "spell") => row.flatMap((c, i) => (c ? [] : [zoneKey("me", zone, i)]));
            if (monster && (verbs.has("summon") || verbs.has("special"))) free(view.me.monsters, "monster").forEach((k) => preview.set(k, "up"));
            else if (monster && verbs.has("set")) free(view.me.monsters, "monster").forEach((k) => preview.set(k, "side"));
            if (!monster && (verbs.has("set-spell") || verbs.has("activate"))) {
                if (data?.race === "Field") {
                    if (!view.me.field) preview.set(zoneKey("me", "field", 0), "up");
                } else free(view.me.spells, "spell").forEach((k) => preview.set(k, "up"));
            }
        }
        const onZone = (key: string) => {
            if (prompt?.kind !== "place") return;
            const z = prompt.zones.find((x) => keyOf(x) === key);
            if (!z) return;
            if (prompt.count === 1) return answer({ kind: "choice", id: z.id });
            setPicked((p) => (p.includes(z.id) ? p.filter((x) => x !== z.id) : p.length < prompt.count ? [...p, z.id] : p));
        };
        // The cards the newest chain link targets: marked on the board while it waits to resolve.
        const targeted = new Set(view?.chain[view.chain.length - 1]?.targets ?? []);
        return {
            glow, picked: chosen, targeted, destroying: effects.destroying, landing: effects.landing, flaring: effects.flaring, hit: effects.hit, floats: effects.floats,
            zones, chosenZones, onZone, preview, raised: held?.card.uid ?? null,
        };
    }, [prompt, boardPick, picked, effects, answer, placing, held, view, cards, choosing]);

    /** An action's name, as the game calls it: a Level 5 or higher monster is Tribute Summoned (or Set). */
    const actionLabel = (a: Action) => {
        const level = cards.get(a.code)?.level ?? 0;
        if (a.verb === "summon") return level >= 5 ? "Tribute Summon" : "Normal Summon";
        if (a.verb === "set") return level >= 5 ? "Tribute Set" : "Set";
        if (a.verb === "attack-direct") return "Attack directly";
        return VERB[a.verb];
    };
    const choose = (a: Action) => {
        setPlacing(PLACES.has(a.verb) ? a.verb : null);
        answer({ kind: "choice", id: a.id });
    };

    const togglePick = (id: number, max: number, min: number) => {
        if (prompt?.kind !== "cards") return;
        if (prompt.step) return answer({ kind: "choice", id });
        if (max === 1 && min === 1) return answer({ kind: "many", ids: [id] });
        setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < max ? [...p, id] : p));
    };

    const onCard = (card: DuelCardView, side: Side, zone: Zone) => {
        if (held?.card.uid === card.uid && unplace()) return;
        if (prompt?.kind === "cards" && boardPick) {
            const c = pickById.get(card.uid);
            if (c) return togglePick(c.id, prompt.max, prompt.min);
            const back = prompt.step?.chosen.find((x) => x.uid === card.uid);
            if (back) return answer({ kind: "choice", id: back.id });
        }
        // A card you can use now (after "Yes" to "Activate a card?") is picked up like one on your turn:
        // its choices pop up over it, with its details.
        const usable = prompt?.kind === "chain" && (choosing || prompt.forced) && prompt.options.some((o) => o.uid === card.uid);
        if (usable || (prompt?.kind === "actions" && prompt.actions.some((a) => a.uid === card.uid))) {
            // Pick the card up (or put it back down with a second tap). On wide screens it also shows in the detail panel.
            if (held?.card.uid === card.uid) {
                sfx.putDown();
                return setHeld(null);
            }
            // Where its choices pop up: just above the card (a hand card rises first).
            const el = document.querySelector(`[data-uid="${card.uid}"]`), arena = document.querySelector(".df-arena");
            const r = el?.getBoundingClientRect(), a = arena?.getBoundingClientRect();
            const at = r && a ? { x: r.left + r.width / 2 - a.left, y: r.top - a.top - (zone === "hand" ? r.height * 0.42 : 4) } : { x: 0, y: 0 };
            sfx.pickUp();
            setHeld({ card, side, zone, at });
            if (!isPhone && card.code) setDetail(card.code);
            return;
        }
        // Your own card tapped while your last answer is on its way, or while the reply is still
        // playing out: its actions are a moment away, so the tap waits for them (then picks it up)
        // rather than open the card.
        if (side === "me" && (duel.answered || (duel.playing && !!state?.prompt))) {
            setQueuedTap({ card, side, zone });
            return;
        }
        // A card waiting for its zone or its Tributes stays up whatever else you tap.
        if (!keepHeld) setHeld(null);
        // In the Battle Phase, a monster of yours with no attack offered says why, instead of nothing
        // happening (a second tap opens the card as usual).
        if (prompt?.kind === "actions" && prompt.phase === "battle" && side === "me" && zone === "monster" && card.faceUp && notice?.uid !== card.uid) {
            setNotice({
                uid: card.uid,
                text: card.defense ? "It's in Defense Position, so it can't attack." : "It can't attack right now: it has attacked already, or an effect on the field stops it (Gravity Bind, Swords of Revealing Light…).",
            });
            return;
        }
        if (card.code && (card.faceUp || side === "me")) look(card.code);
    };

    // A tap that waited for the board to catch up: once your actions are offered, it picks the card up.
    useEffect(() => {
        if (!queuedTap || duel.answered || duel.playing) return;
        setQueuedTap(null);
        if (prompt?.kind === "actions" && prompt.actions.some((a) => a.uid === queuedTap.card.uid)) onCard(queuedTap.card, queuedTap.side, queuedTap.zone);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- onCard is rebuilt every render
    }, [queuedTap, duel.answered, duel.playing, prompt]);

    // A phase tapped a moment early: taken once the reply offers it (and dropped if it doesn't).
    const [queuedPhase, setQueuedPhase] = useState<Phase | null>(null);
    const scenes = useScenes(fieldCode(view?.me.field), fieldCode(view?.opp.field), view?.mode === "MR1" || view?.mode === "MR2", sceneImage);
    useEffect(() => {
        if (!queuedPhase || duel.answered || duel.playing) return;
        setQueuedPhase(null);
        const next = prompt?.kind === "actions" ? prompt.next.find((n) => n.to === queuedPhase) : undefined;
        if (next) answer({ kind: "choice", id: next.id });
    }, [queuedPhase, duel.answered, duel.playing, prompt, answer]);

    const onPile = (side: Side, zone: "grave" | "banished" | "extra") => {
        if (!view) return;
        // Question: its first monster is named from memory, so the Graveyard stays shut meanwhile.
        if (zone === "grave" && view[side].graveHidden) return setNotice({ uid: `${side}:grave`, text: `You can't look at ${view.opp.name}'s Graveyard while Question is being resolved.` });
        // Only your own Extra Deck can be looked through (the server sends no one else's).
        const list = zone === "extra" ? view[side].extraCards ?? [] : view[side][zone];
        const what = zone === "grave" ? "Graveyard" : zone === "banished" ? "banished cards" : "Extra Deck";
        setBrowse({ title: `${side === "me" ? "Your" : `${view.opp.name}'s`} ${what}`, cards: zone === "extra" ? list : [...list].reverse() });
    };

    // Game 1's rock-paper-scissors, when you didn't see it decided (your rival or the bot won and
    // chose at once): its showdown opens the board, and the duel starts when you close it (Duel!),
    // as it does when you won and chose. Once per duel in this browser.

    const recording = useRecorderNotes({ view, held, detail, effects, playing: duel.playing, prompt, promptKey, seq: state?.seq });

    const [rpsChecked, setRpsChecked] = useState(false);
    const [rpsOpen, setRpsOpen] = useState(false);
    if (!rpsChecked && state && view) {
        setRpsChecked(true);
        // (By the first look the bot may have played its first turn already.)
        setRpsOpen(!!state.match?.rps && state.view.turn <= 2 && !sessionStorage.getItem(rpsSeenKey(duelId)));
    }
    // The duel goes on once the showdown is closed (or there's none): the rival's first moves play after it, not under it.
    const { release } = duel;
    useEffect(() => {
        if (rpsChecked && !rpsOpen) release();
    }, [rpsChecked, rpsOpen, release]);
    useEffect(() => {
        if (!rpsOpen) return;
        sessionStorage.setItem(rpsSeenKey(duelId), "1");
    }, [rpsOpen, duelId]);

    if (!state || !view) {
        return <div className="df-arena"><div className="df-loading">{duel.failure ? "The duel couldn't be loaded. Check your connection and open it again." : "Shuffling the decks…"}</div></div>;
    }

    // ---- the phase bar --------------------------------------------------------------------

    // While your last move is on its way (or its reply is playing out) the bar stays as it was, so
    // it doesn't blink off and on with every tap; a phase tapped in that moment waits for the reply.
    const live = prompt?.kind === "actions" ? prompt : null;
    const barPrompt = live ?? (state.prompt?.kind === "actions" && (duel.answered || (duel.playing && view.turnPlayer === "me")) ? state.prompt : null);
    const nextIds = new Map(barPrompt ? barPrompt.next.map((n) => [n.to as Phase, n.id]) : []);
    const phaseBar = (
        <div className="df-phases">
            <span className="df-turn">
                <b>Turn {view.turn}{state.match && state.match.games > 1 ? ` · G${state.match.game} ${state.match.score[0]}–${state.match.score[1]}` : ""}</b>
                <span>{view.turnPlayer === "me" ? "Your turn" : `${view.opp.name}'s turn`}</span>
            </span>
            <div className="df-phases__pills" role="tablist" aria-label="Phases">
                {PHASES.map((p) => {
                    const id = nextIds.get(p);
                    return (
                        <button key={p} type="button" role="tab" aria-selected={view.phase === p} aria-label={PHASE_NAME[p]} disabled={id === undefined}
                            className={`df-phase ${view.phase === p ? "is-on" : ""} ${id !== undefined ? "is-next" : ""}`}
                            onClick={() => (id === undefined ? undefined : live ? answer({ kind: "choice", id }) : setQueuedPhase(p))}>
                            {p}
                        </button>
                    );
                })}
            </div>
            <button type="button" className="df-menu-btn" onClick={() => (local?.taught ? onLeave(null) : setDuelMenu("open"))} aria-label={local?.taught ? "Leave the lesson" : "Duel menu"}>{local?.taught ? "✕" : "⋯"}</button>
        </div>
    );

    // ---- the question, as a sheet (phones) or a panel (wide screens) ---------------------

    // A sheet swiped down on a phone: a question tucks away into a tab (look at the board, tap the
    // tab to answer); anything else (the duel menu, a list of cards) closes.
    // A pick of cards where they lie that takes cards from your hand too (Polymerization's materials,
    // a Quick-Play to chain): its bar sits above the hand, which a phone's bar would otherwise cover.
    const handPick = prompt?.kind === "cards" ? prompt.cards.some((c) => c.side === "me" && c.where === "hand")
        : prompt?.kind === "chain" ? prompt.options.some((o) => o.where === "hand") : false;
    const sheet = sheetMaker({ tucked, setTucked, promptKey, isPhone, handPick, look });
    // While the rival's Question is being resolved their Graveyard is shut, and so is the list of what went there.
    const logShut = !!view.opp.graveHidden;

    let question: ReactNode = null;
    // The card you've picked up: what you can do with it, in the bar above your hand.
    const heldActions = held && prompt?.kind === "actions" ? prompt.actions.filter((a) => a.uid === held.card.uid) : [];
    const heldChain = held && prompt?.kind === "chain" ? prompt.options.filter((o) => o.uid === held.card.uid) : [];
    if (held && heldChain.length && !browse && duelMenu === "closed") {
        question = (
            <motion.div key={`held:${held.card.uid}`} {...STEADY} className="df-pop" style={{ left: `clamp(70px, ${held.at.x}px, calc(100% - 70px))`, top: held.at.y }}
                initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={{ type: "spring", stiffness: 520, damping: 30 }}>
                {heldChain.map((o) => (
                    <button key={o.id} type="button" className="df-pop__btn" onClick={() => answer({ kind: "choice", id: o.id })}>
                        Activate
                        {o.text && heldChain.length > 1 && <small>{o.text}</small>}
                    </button>
                ))}
                {isPhone && held.card.code > 0 && <button type="button" className="df-pop__btn df-pop__btn--quiet" onClick={() => look(held.card.code)}>Details</button>}
            </motion.div>
        );
    } else if (held && (heldActions.length || duel.answeredKind === "actions") && !browse && duelMenu === "closed") {
        question = (
            // The card's choices pop up over it, Master Duel style: no strip across the screen.
            <motion.div key={`held:${held.card.uid}`} {...STEADY} className="df-pop" style={{ left: `clamp(70px, ${held.at.x}px, calc(100% - 70px))`, top: held.at.y }}
                initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={{ type: "spring", stiffness: 520, damping: 30 }}>
                {heldActions.map((a) => (
                    <button key={a.id} type="button" className="df-pop__btn" onClick={() => choose(a)}>
                        {a.verb === "reposition" && !held.card.faceUp ? "Flip Summon" : actionLabel(a)}
                        {a.verb === "activate" && a.text && heldActions.filter((x) => x.verb === "activate").length > 1 && <small>{a.text}</small>}
                    </button>
                ))}
                {isPhone && held.card.code > 0 && <button type="button" className="df-pop__btn df-pop__btn--quiet" onClick={() => look(held.card.code)}>Details</button>}
            </motion.div>
        );
    } else if (browse) {
        question = sheet(browse.title, <><div className="df-sheet__list">{browse.cards.map((c) => (
            <button key={c.uid} type="button" className="df-listcard" onClick={() => look(c.code)}><img src={cardImage(c.code)} alt="" /><span>{name(c.code)}</span></button>
        ))}</div>{option("Close", () => setBrowse(null), { quiet: true })}</>, { onSwipe: () => setBrowse(null) });
    } else if (duelMenu !== "closed") {
        question = duelMenuSheet({ counts: !!counts, duelMenu, setDuelMenu, sheet, state, duel, prefs, music, isPhone, recording, log, logShut, name, onFated: playVideo, onReport: () => openBugReport({ duelId }) });
    } else if (prompt) {
        const listPick = listPickMaker({ isPhone, eyed, setEyed, setDetail, promptKey, look, name, view });
        question = promptQuestion({ prompt, view, duel, name, sheet, listPick, picked, setPicked, choosing, setChoosing, dropHeld: () => setHeld(null), togglePick, boardPick, quietPlace, promptKey });
    } else if (waiting && slow) {
        question = (
            <motion.div key="wait" {...STEADY} className="df-hint df-hint--wait" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {state.rival.solo ? "Passing…" : state.rival.bot ? "The bot is thinking…" : `${state.rival.name} is thinking…`}
            </motion.div>
        );
    }

    // ---- banners, the chain, the result ----------------------------------------------------

    const result = state.result && !duel.playing ? state.result : null;
    const overlay = (
        <>
            {view.chain.length > 0 && (
                <div className="df-chain" aria-label="Chain">
                    {view.chain.map((l, i) => (
                        <div key={i} className={`df-chain__link df-chain__link--${l.side}`}>
                            <img src={cardImage(l.code)} alt={name(l.code)} />
                            <b>{i + 1}</b>
                        </div>
                    ))}
                </div>
            )}
            <DuelBanner banner={effects.banner} view={view} name={name} onAck={duel.acknowledge} />
            {/* Cards on their way from a deck stay hidden where they'll land until they arrive. */}
            {effects.dealing.length > 0 && <style>{`${effects.dealing.map((u) => `[data-uid="${u}"]`).join(",")}{opacity:0 !important}`}</style>}
            {/* Held only while your answer is on its way (a moment): a question waiting behind the reply's
                animations doesn't keep the old one up, stale, all that time. */}
            <SteadyQuestion question={question} hold={duel.answered} />
            <AnimatePresence>
                {notice && (
                    <motion.div key={notice.uid} {...STEADY} className="df-notice" role="status" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} onClick={() => setNotice(null)}>
                        {notice.text}
                    </motion.div>
                )}
            </AnimatePresence>
            {!duel.connected && !result && <div className="df-offline">Reconnecting…</div>}
            {duel.failure && <div className="df-offline">{duel.failure}</div>}
            {state.retry && prompt && <div className="df-retry">That isn&apos;t allowed right now. Try another choice.</div>}
            {state.callOff && !result && (
                <div className="df-calloff" role="status">
                    {state.callOff === "asking" ? <>
                        <p><b>{state.rival.name}</b> asks to call the duel off. Nobody wins and nothing is recorded.</p>
                        <div className="df-calloff__row">
                            <button type="button" className="df-opt" onClick={() => duel.callOff(true)}>Call it off</button>
                            <button type="button" className="df-opt df-opt--quiet" onClick={() => duel.callOff(false)}>Keep dueling</button>
                        </div>
                    </> : <>
                        <p>{state.callOffAlone?.now ? `${state.rival.name} hasn't answered for a day. You can end the duel without them; nothing is recorded.` : `You asked to call the duel off. Waiting for ${state.rival.name}…`}</p>
                        {state.callOffAlone && !state.callOffAlone.now && <p className="df-calloff__when">No answer by {new Date(state.callOffAlone.at).toLocaleString([], { weekday: "long", hour: "2-digit", minute: "2-digit" })}? Then you can end it alone.</p>}
                        <div className="df-calloff__row">{state.callOffAlone?.now && <button type="button" className="df-opt" onClick={() => duel.callOff(true)}>End the duel</button>}<button type="button" className="df-opt df-opt--quiet" onClick={() => duel.callOff(false)}>Take it back</button></div>
                    </>}
                </div>
            )}
            {video && <HeartVideo onClose={shutVideo} />}
            {local?.taught && <TutorialCoach prompt={duel.answered ? null : prompt} view={view} won={!!result} onDone={() => onLeave("win")} />}
            {result && !local?.taught && <DuelResult result={result} match={state.match} rival={{ name: view.opp.name, bot: state.rival.bot && !counts, speaks }} board={{ id: duelId, lp: [view.me.lp, view.opp.lp], turn: view.turn }} prize={prize} onLeave={onLeave} onNext={onNext} />}
        </>
    );

    // The art shows as soon as you point at a card; its text joins it once the card data is in.
    const detailCard = detail ? cards.get(detail) : null;
    const detailPanel = detail ? (
        <div className="df-detail">
            <img src={cardImage(detail)} alt={detailCard?.name ?? ""} />
            {detailCard && <CardPlate card={printedIn(detailCard, "", 0, "In this duel")} className="df-detail__plate" />}
        </div>
    ) : <p className="df-detail__empty">Point at a card to read it.</p>;
    const logPanel = logShut ? <p className="df-detail__empty">Closed while Question is being resolved.</p> : (
        <ol className="df-log__list">
            {log.map((l) => <DuelLogLine key={l.key} line={l} name={name} onFated={playVideo} />)}
        </ol>
    );

    const props = { view, marks, onCard, onPile, onHover: setDetail, phaseBar, overlay };
    return (
        <div
            className={`df-arena ${duel.answered ? "is-sent" : ""}`}
            data-mat={prefs.mat}
            data-scene={scenes.mine || scenes.theirs ? "on" : undefined}
            style={MAT_ART}
            // A tap anywhere else puts a picked-up card back down.
            onClick={(e) => {
                if ((e.target as Element).closest(".df-pop, [data-uid], .df-zone__pick")) return;
                if (unplace()) return;
                if (held && !keepHeld && !duel.answered) {
                    sfx.putDown();
                    setHeld(null);
                }
            }}
        >
            <FieldScene {...scenes} />
            <LayoutGroup>
                {isPhone ? <PhoneBoard {...props} /> : <DesktopBoard {...props} detail={detailPanel} log={logPanel} />}
            </LayoutGroup>
            {closeUp && <CardCloseUp card={closeUp} quiet onClose={() => setCloseUp(null)} />}
            {rpsOpen && state.match?.rps && (() => {
                const { mine, theirs, won } = state.match.rps;
                // Turn 1 is the first player's: the winner went first if it's theirs.
                const winnerFirst = (view.turnPlayer === "me") === won;
                return (
                    <div className="df-rps" onClick={() => setRpsOpen(false)}>
                        <RpsShowdown mine={mine} theirs={theirs} rival={view.opp.name}>
                            <p className="df-rps__first">{won ? "You" : view.opp.name} chose to go {winnerFirst ? "first" : "second"}.</p>
                            <button type="button" className="df-opt">Duel!</button>
                        </RpsShowdown>
                    </div>
                );
            })()}
        </div>
    );
}
