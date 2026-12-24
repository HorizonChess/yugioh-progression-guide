"use client";

import { isValidElement, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { clearDuelPushes } from "@/lib/push-client";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import DuelResult from "./DuelResult";
import { loneMust, zoneKey, type ActionVerb, type DuelCardView, type DuelEvent, type DuelPrompt, type DuelView, type Phase, type PlaceZone, type PromptCard, type Side, type Zone } from "@ygo/shared";
import { CardCloseUp, CardPlate } from "@/components/card/CardPlate";
import { printedIn, type StageCard } from "@/components/packs/stage/plate";
import { fetchCardsByIds, type Card } from "@/lib/api";
import { useIsPhone } from "@/lib/useIsPhone";
import { rpsSeenKey } from "./PreGame";
import RpsShowdown from "./RpsShowdown";

import { DesktopBoard, PhoneBoard } from "./Boards";
import { NameDeclare } from "./NameDeclare";
import FieldScene, { fieldCode, useFieldMusic } from "./FieldScene";
import { cardImage, type CardMarks, type Pose } from "./parts";
import { DUEL_ASKS, DUEL_MATS, setDuelPrefs, useDuelPrefs } from "./duel-prefs";
import { asset } from "@/lib/utils";
import { sfx } from "./sfx";
import { musicOn, musicPlays, onSoundChange, setMusicOn, soundOn } from "@/components/packs/stage/fx";
import { useDuel, type LocalGame } from "./useDuel";
import { useSteady } from "./useSteady";
import { clearRecorder, noteEvent, noteRecorder, recorderLog, recorderOn, recorderText, useDuelRecorder } from "./recorder";
import "./duel-field.css";
import "./duel-mats.css";

/** The coin a card flips and the die it rolls (tools/blender/render_props.py, packed by scripts/images/prop-art.mjs). */
const COIN = { heads: { backgroundImage: `url('${asset("/ui/duel/coin-heads.webp")}')` }, tails: { backgroundImage: `url('${asset("/ui/duel/coin-tails.webp")}')` } };
const DIE = [1, 2, 3, 4, 5, 6].map((n) => `url('${asset(`/ui/duel/die-${n}.webp`)}')`);
/** The art the mats' looks use, handed to their CSS through asset() (which knows the base path). */
const MAT_ART = { "--mat-stone": `url('${asset("/ui/record-match/stone.webp")}')`, "--mat-eye": `url('${asset("/ui/millennium-eye.webp")}')` } as React.CSSProperties;

const PHASES: Phase[] = ["DP", "SP", "M1", "BP", "M2", "EP"];
const PHASE_NAME: Record<Phase, string> = { DP: "Draw", SP: "Standby", M1: "Main 1", BP: "Battle", M2: "Main 2", EP: "End" };
const VERB: Record<ActionVerb, string> = {
    summon: "Normal Summon", special: "Special Summon", set: "Set", "set-spell": "Set", reposition: "Change battle position",
    activate: "Activate", attack: "Attack", "attack-direct": "Attack",
};
const ON_BOARD: Zone[] = ["hand", "monster", "spell", "field", "pendulum"];

/** Card data (names, text) for the codes on screen, fetched as new ones appear. */
function useCards(codes: number[]) {
    const [cards, setCards] = useState<Map<number, Card>>(new Map());
    const asked = useRef(new Set<number>());
    const key = [...new Set(codes.filter((c) => c > 0))].sort((a, b) => a - b).join(",");
    useEffect(() => {
        const ids = key ? key.split(",").map(Number).filter((id) => !asked.current.has(id)) : [];
        if (!ids.length) return;
        ids.forEach((id) => asked.current.add(id));
        fetchCardsByIds(ids).then((list) => {
            // Ids that didn't come back may be asked again, the next time the cards on screen change.
            const got = new Set(list.map((c) => c.id));
            ids.forEach((id) => !got.has(id) && asked.current.delete(id));
            setCards((m) => new Map([...m, ...list.map((c) => [c.id, c] as const)]));
        });
    }, [key]);
    return cards;
}

const codesOf = (view: DuelView | null, prompt: DuelPrompt | null) => {
    if (!view) return [];
    const all = (["me", "opp"] as const).flatMap((s) => {
        const v = view[s];
        return [...v.hand, ...v.monsters, ...v.spells, v.field, ...v.pendulum, ...v.grave, ...v.banished, ...(v.extraCards ?? [])];
    });
    const fromPrompt = prompt && "cards" in prompt ? prompt.cards.map((c) => c.code) : prompt?.kind === "chain" ? prompt.options.map((o) => o.code) : [];
    return [...all.flatMap((c) => (c?.code ? [c.code] : [])), ...view.chain.map((c) => c.code), ...fromPrompt];
};

/** Every card on the view by uid, to name the cards an event is about. */
const byUid = (view: DuelView) => {
    const map = new Map<string, DuelCardView>();
    for (const s of ["me", "opp"] as const) {
        const v = view[s];
        for (const c of [...v.hand, ...v.monsters, ...v.spells, v.field, ...v.pendulum, ...v.grave, ...v.banished]) if (c) map.set(c.uid, c);
    }
    return map;
};

/** Whose a card on the board is, by its uid. */
const sideOf = (view: DuelView, uid: string): Side | null => {
    for (const s of ["me", "opp"] as const) {
        const v = view[s];
        if ([...v.hand, ...v.monsters, ...v.spells, v.field, ...v.pendulum, ...v.grave, ...v.banished].some((c) => c?.uid === uid)) return s;
    }
    return view.extraMonsters.find((z) => z?.card.uid === uid)?.side ?? null;
};

/** "your Dark Magician and Rival's Set card": the cards a chain link targets, in words. */
const targetsInWords = (view: DuelView, uids: readonly string[], name: (code: number) => string, rival: string) => {
    const cards = byUid(view);
    view.extraMonsters.forEach((z) => z && cards.set(z.card.uid, z.card));
    const words = uids.flatMap((uid) => {
        const c = cards.get(uid);
        if (!c) return [];
        const what = c.faceUp && c.code > 0 ? name(c.code) : "Set card";
        return [`${sideOf(view, uid) === "me" ? "your" : `${rival}'s`} ${what}`];
    });
    return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0] ?? "";
};

type Action = Extract<DuelPrompt, { kind: "actions" }>["actions"][number];
/** Verbs that put a card from the hand onto the field. */
const PLACES: ReadonlySet<ActionVerb> = new Set(["summon", "special", "set", "set-spell", "activate"]);

/**
 * Fades are run frame by frame, not handed to the browser: a browser-run opacity animation (framer's
 * "accelerated" path) drops its end value for one frame as it finishes, so a menu fading in blinks
 * out and one fading out blinks back. An `onUpdate` handler keeps framer on its own frame loop.
 */
const STEADY = { onUpdate: () => {} };

export default function DuelScreen({ duelId, local, prize, onLeave, onNext }: {
    duelId: string;
    /** The deck won by winning this match (Bots Arena: the duelist's own, as `id:era`), told on the result if it's new. */
    prize?: string;
    /** A practice game against the bot, played on this device. */
    local?: LocalGame;
    /** Leaving once it's all over, with how it went (null: nothing was recorded). */
    onLeave: (result: "win" | "loss" | "draw" | null) => void;
    /** On to the next game of the match (its duel id). */
    onNext?: (duelId: string) => void;
}) {
    const isPhone = useIsPhone();
    // A log line is worded when it's drawn, so a card whose name arrives later (one an effect
    // shows from a hidden hand) gets named once it's known.
    const [log, setLog] = useState<{ key: number; say: (name: (code: number) => string) => string; side?: Side }[]>([]);
    // Cards the view doesn't hold that events show (revealed from a hand or the Deck): their names are fetched too.
    const [shown, setShown] = useState<number[]>([]);
    const namesRef = useRef<(code: number) => string>(() => "a card");
    const onEvent = useCallback((e: DuelEvent, view: DuelView) => {
        noteEvent(e);
        if (e.k === "reveal" && e.codes.length) setShown((s) => [...new Set([...s, ...e.codes])]);
        if (e.k === "declare" && e.code) setShown((s) => [...new Set([...s, e.code!])]);
        if (!describe(e, view, namesRef.current)) return;
        const say = (name: (code: number) => string) => describe(e, view, name) ?? "";
        setLog((l) => [...l.slice(-199), { key: Math.random(), say, side: "side" in e ? (e.side ?? undefined) : undefined }]);
    }, []);
    // Game 1's showdown may open the board (below): until it's known, the duel holds after the opening deal.
    const [holdOpening] = useState(() => typeof window !== "undefined" && !!duelId && !sessionStorage.getItem(rpsSeenKey(duelId)));
    const duel = useDuel(duelId, onEvent, local, holdOpening);
    const { state, view, prompt, effects } = duel;
    useFieldMusic(view);
    const cards = useCards([...codesOf(view, prompt), ...shown]);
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
        /* eslint-disable react-hooks/set-state-in-effect -- reset per question */
        setPicked([]);
        setChoosing(false);
        if (!keepHeld) setHeld(null);
        /* eslint-enable react-hooks/set-state-in-effect */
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
    // The recorder (off unless switched on): cards that move, vanish or are drawn twice, with what led up to it.
    const [recording] = useState(recorderOn);
    // Cards meant to move where they are: the one held up (and, for a hand card, the hand making room),
    // one breaking, ones being dealt (hidden until their card lands).
    const recQuiet = useMemo(() => [...(held ? [held.card.uid] : []), ...(held?.zone === "hand" && view ? view.me.hand.map((c) => c.uid) : []), ...effects.destroying, ...effects.dealing], [held, view, effects.destroying, effects.dealing]);
    useDuelRecorder(recording, view, recQuiet);
    useEffect(() => {
        if (recording) noteRecorder("question", prompt ? { seq: state?.seq, kind: prompt.kind } : null);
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
        if (recording) noteRecorder("playing", duel.playing);
    }, [recording, duel.playing]);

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
        return <div className="df-arena"><div className="df-loading">Shuffling the decks…</div></div>;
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
            <button type="button" className="df-menu-btn" onClick={() => setDuelMenu("open")} aria-label="Duel menu">⋯</button>
        </div>
    );

    // ---- the question, as a sheet (phones) or a panel (wide screens) ---------------------

    // A sheet swiped down on a phone: a question tucks away into a tab (look at the board, tap the
    // tab to answer); anything else (the duel menu, a list of cards) closes.
    // A pick of cards where they lie that takes cards from your hand too (Polymerization's materials,
    // a Quick-Play to chain): its bar sits above the hand, which a phone's bar would otherwise cover.
    const handPick = prompt?.kind === "cards" ? prompt.cards.some((c) => c.side === "me" && c.where === "hand")
        : prompt?.kind === "chain" ? prompt.options.some((o) => o.where === "hand") : false;
    const sheet = (title: string, body: ReactNode, opts: { text?: string; code?: number; compact?: boolean; onSwipe?: () => void } = {}) => (
        !opts.onSwipe && tucked === promptKey ? (
            <motion.button key="tab" type="button" className="df-tab" {...STEADY} onClick={() => setTucked(null)}
                initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 30, opacity: 0 }}>
                <span aria-hidden>▲</span> {title}
            </motion.button>
        ) : (
        // A question is keyed "sheet" (it stays up through the gap to the next one); something you
        // opened yourself (the duel menu, a list of cards) is "menu", and goes as soon as you close it.
        <motion.div key={opts.onSwipe ? "menu" : "sheet"} {...STEADY} className={`df-sheet ${opts.compact ? "df-sheet--compact" : ""} ${opts.compact && handPick ? "df-sheet--over-hand" : ""}`}
            initial={{ y: "70%", opacity: 1 }} animate={{ y: 0, opacity: 1 }} exit={{ y: "70%", opacity: 0 }} transition={{ type: "spring", stiffness: 420, damping: 36 }}
            drag={isPhone ? "y" : false} dragDirectionLock dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.9 }}
            onDragEnd={(_, info) => {
                if (info.offset.y > 70 || info.velocity.y > 500) (opts.onSwipe ?? (() => setTucked(promptKey)))();
            }}>
            <div className="df-sheet__grip" />
            <div className="df-sheet__head">
                {opts.code ? <img className="df-sheet__thumb" src={cardImage(opts.code)} alt="" onClick={() => look(opts.code!)} /> : null}
                <div>
                    <h2 className="df-sheet__title">{title}</h2>
                    {opts.text && <p className="df-sheet__text">{opts.text}</p>}
                </div>
            </div>
            {body}
        </motion.div>
        )
    );
    const option = (label: string, run: () => void, extra: { note?: string; disabled?: boolean; quiet?: boolean } = {}) => (
        <button key={label + (extra.note ?? "")} type="button" className={`df-opt ${extra.quiet ? "df-opt--quiet" : ""}`} disabled={extra.disabled} onClick={run}>
            <span>{label}</span>{extra.note && <small>{extra.note}</small>}
        </button>
    );
    // Taking back the move being set up (its zone, position or Tributes), when the question allows it.
    const backOption = (p: { back?: boolean }) => p.back && option("Back", () => duel.back(), { quiet: true });
    // `ordered`: the order they're picked in counts (the first goes on top), so each picked card shows its place.
    // Cards chosen from a list (a Deck, a Graveyard, a hand shown): each can be read before it's
    // chosen. A wide screen shows the card you point at in the detail panel, and a tap chooses. A
    // phone has no pointing: the first tap asks "Select" or "Details" on the card itself.
    const listPick = (list: PromptCard[], selected: number[], onTap: (id: number) => void, ordered?: boolean) => (
        <div className="df-sheet__list">
            {list.map((c) => {
                const on = selected.includes(c.id);
                const body = <>
                    <img src={c.code ? cardImage(c.code) : cardImage(0)} alt="" />
                    {ordered && on && <b className="df-listcard__order">{selected.indexOf(c.id) + 1}</b>}
                    <span>{c.code ? name(c.code) : c.where === "hand" ? "A card in their hand" : "Face-down card"}</span>
                    <small>{c.side === "opp" ? `${view.opp.name}'s ` : ""}{c.where === "grave" ? "Graveyard" : c.where === "banished" ? "banished" : c.where === "deck" ? "Deck" : c.where === "extra" ? "Extra Deck" : c.where}</small>
                </>;
                if (isPhone && c.code > 0 && eyed?.key === promptKey && eyed.id === c.id) return (
                    <div key={c.id} className={`df-listcard is-eyed ${on ? "is-picked" : ""}`}>
                        {body}
                        <div className="df-listcard__ask">
                            <button type="button" className="df-pop__btn" onClick={() => (setEyed(null), onTap(c.id))}>{on ? "Unselect" : "Select"}</button>
                            <button type="button" className="df-pop__btn df-pop__btn--quiet" onClick={() => look(c.code)}>Details</button>
                        </div>
                    </div>
                );
                return (
                    <button key={c.id} type="button" className={`df-listcard ${on ? "is-picked" : ""}`}
                        onMouseEnter={() => !isPhone && c.code > 0 && setDetail(c.code)}
                        onClick={() => (isPhone && c.code > 0 ? setEyed({ key: promptKey, id: c.id }) : onTap(c.id))}>
                        {body}
                    </button>
                );
            })}
        </div>
    );

    // The card that's asking, when one is: the chain link being activated or resolved.
    const askingLink = view.chain[view.chain.length - 1];
    const askedBy = askingLink ? { code: askingLink.code, text: `For ${name(askingLink.code)}` } : {};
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
    } else if (duelMenu === "surrender") {
        question = sheet("Surrender this duel?", <div className="df-sheet__options">{option("Surrender", () => (setDuelMenu("closed"), duel.concede()))}{option("Keep dueling", () => setDuelMenu("closed"), { quiet: true })}</div>, { text: state.match && state.match.games > 1 ? `${state.rival.name} takes game ${state.match.game} of the match${state.rival.bot ? ". It's only practice." : ", which counts for the series."}` : state.rival.bot ? "It's only practice." : `${state.rival.name} wins the duel, and the result counts for the series.`, onSwipe: () => setDuelMenu("closed") });
    } else if (duelMenu === "log") {
        // Phones have no room for the log beside the board: it's here, the latest first.
        question = sheet("What happened", <>
            {logShut ? <p className="df-sheet__text">Closed while Question is being resolved: its answer is in here.</p>
                : <ol className="df-log__list df-log__list--sheet" onPointerDown={(e) => e.stopPropagation() /* scrolls; doesn't drag the sheet */}>{[...log].reverse().map((l) => <li key={l.key} className={l.side ? `is-${l.side}` : ""}>{l.say(name)}</li>)}</ol>}
            <div className="df-sheet__options">{option("Back to the duel", () => setDuelMenu("closed"), { quiet: true })}</div>
        </>, { onSwipe: () => setDuelMenu("closed") });
    } else if (duelMenu === "open") {
        question = sheet("Duel menu", <div className="df-sheet__options">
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
    } else if (prompt) {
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
                const forcedHint = lone ? "Tap it to go on, or use another glowing card first"
                    : extras ? `${musts.join(" and ")} can't be skipped; the one you pick first resolves last. Your other glowing cards are optional`
                    : "None can be skipped; the one you pick first resolves last. Tap a glowing card";
                const title = prompt.forced ? (lone ? `${musts[0]}'s effect happens now` : "These all happen: which goes on the chain first?") : !last ? (prompt.ask ?? "Activate a card?") : last.side === "me" ? "Chain another card?" : `Respond to ${name(last.code)}?`;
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
                        {!prompt.forced && option("Back", () => (setHeld(null), setChoosing(false)), { quiet: true })}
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
            <AnimatePresence>
                {effects.banner && (
                    <motion.div key={effects.banner.key} {...STEADY} className={`df-banner df-banner--${"side" in effects.banner ? effects.banner.side : "me"} df-banner--${effects.banner.kind}`}
                        initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 1.08 }} transition={{ type: "spring", stiffness: 380, damping: 26 }}>
                        {effects.banner.kind === "activate" && <>
                            <img src={cardImage(effects.banner.code)} alt="" />
                            <div><h3>{name(effects.banner.code)}</h3><p>Chain link {effects.banner.link} · {effects.banner.side === "me" ? "you" : view.opp.name}</p></div>
                        </>}
                        {effects.banner.kind === "turn" && <div><h3>{effects.banner.side === "me" ? "Your turn" : `${view.opp.name}'s turn`}</h3><p>Turn {effects.banner.turn}</p></div>}
                        {effects.banner.kind === "coin" && (() => {
                            const b = effects.banner;
                            const who = (side: Side) => (side === "me" ? "You" : view.opp.name);
                            const word = (r: "heads" | "tails") => (r === "heads" ? "Heads" : "Tails");
                            return (
                                <div className="df-toss">
                                    <p>{b.call ? `${who(b.call.side)} call${b.call.side === "me" ? "" : "s"} ${b.call.heads ? "Heads" : "Tails"}` : `${who(b.side)} toss${b.side === "me" ? "" : "es"} a coin`}</p>
                                    <div className="df-toss__coins">
                                        {b.results.map((r, i) => (
                                            <span key={i} className={`df-coin is-${r}`} style={{ animationDelay: `${i * 0.15}s` }}>
                                                <i className="df-coin__face df-coin__face--heads" style={COIN.heads} />
                                                <i className="df-coin__face df-coin__face--tails" style={COIN.tails} />
                                            </span>
                                        ))}
                                    </div>
                                    <h3 className="df-toss__result">
                                        {b.results.map(word).join(", ")}
                                        {b.call && b.results.length === 1 ? ((b.results[0] === "heads") === b.call.heads ? " · called right" : " · called wrong") : ""}
                                    </h3>
                                </div>
                            );
                        })()}
                        {effects.banner.kind === "declare" && (
                            <div className="df-declare">
                                <p>{effects.banner.side === "me" ? "You declare" : `${view.opp.name} declares`}</p>
                                <b>{effects.banner.code ? name(effects.banner.code) : effects.banner.text}</b>
                            </div>
                        )}
                        {effects.banner.kind === "reveal" && (
                            <div className="df-reveal">
                                <p>{revealWords(effects.banner, view.opp.name)}</p>
                                {effects.banner.codes.length > 0 && (
                                    <div className="df-reveal__cards">
                                        {effects.banner.codes.map((c, i) => <img key={i} src={cardImage(c)} alt={name(c)} style={{ animationDelay: `${i * 0.08}s` }} />)}
                                    </div>
                                )}
                                {/* Up until you've had a look. */}
                                {effects.banner.ack && (
                                    <button type="button" className="df-reveal__ok" autoFocus onClick={duel.acknowledge}>
                                        Got it
                                    </button>
                                )}
                            </div>
                        )}
                        {effects.banner.kind === "dice" && (
                            <div className="df-toss">
                                <p>{effects.banner.side === "me" ? "You roll" : `${view.opp.name} rolls`}</p>
                                <div className="df-toss__coins">
                                    {effects.banner.results.map((r, i) => <span key={i} className="df-die" role="img" aria-label={String(r)} style={{ animationDelay: `${i * 0.15}s`, backgroundImage: DIE[r - 1] }} />)}
                                </div>
                                <h3 className="df-toss__result">{effects.banner.results.join(", ")}</h3>
                            </div>
                        )}
                    </motion.div>
                )}
            </AnimatePresence>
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
                        <p>You asked to call the duel off. Waiting for {state.rival.name}…</p>
                        <div className="df-calloff__row"><button type="button" className="df-opt df-opt--quiet" onClick={() => duel.callOff(false)}>Take it back</button></div>
                    </>}
                </div>
            )}
            {result && <DuelResult result={result} match={state.match} rival={{ name: view.opp.name, bot: state.rival.bot }} prize={prize} onLeave={onLeave} onNext={onNext} />}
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
            {log.map((l) => <li key={l.key} className={l.side ? `is-${l.side}` : ""}>{l.say(name)}</li>)}
        </ol>
    );

    const props = { view, marks, onCard, onPile, onHover: setDetail, phaseBar, overlay };
    return (
        <div
            className={`df-arena ${duel.answered ? "is-sent" : ""}`}
            data-mat={prefs.mat}
            data-scene={fieldCode(view.me.field) || fieldCode(view.opp.field) ? "on" : undefined}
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
            <FieldScene mine={fieldCode(view.me.field)} theirs={fieldCode(view.opp.field)} />
            <span className="df-experimental" title="Dueling in the app is still being built">Experimental</span>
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

/** One line of the duel log, from the player's side of the table. */
/**
 * The question on screen. A sheet stays up, inert, through the moment between one question and
 * the next (see useSteady): the next one takes its place where it stands, so menus never blink.
 */
function SteadyQuestion({ question, hold }: { question: ReactNode; hold: boolean }) {
    const sheet = isValidElement(question) && question.key === "sheet";
    const { value, lingering } = useSteady(question ? { node: question, linger: sheet } : null, 450, hold);
    return (
        <div className={`df-question ${lingering ? "is-lingering" : ""}`}>
            <AnimatePresence>{value?.node}</AnimatePresence>
        </div>
    );
}

function describe(e: DuelEvent, view: DuelView, name: (code: number) => string): string | null {
    const who = (s: Side | null) => (s === "me" ? "You" : view.opp.name);
    const cards = byUid(view);
    switch (e.k) {
        case "turn": return `Turn ${e.turn}: ${e.side === "me" ? "your" : `${view.opp.name}'s`} turn`;
        case "draw": return `${who(e.side)} drew ${e.count === 1 ? "a card" : `${e.count} cards`}`;
        case "hand-shuffle": return `${e.side === "me" ? "Your" : `${view.opp.name}'s`} hand was shuffled`;
        case "summon": return `${who(e.side)} ${e.how === "normal" ? "Normal" : e.how === "flip" ? "Flip" : "Special"} Summoned ${name(e.code)}`;
        case "set": return `${who(e.side)} Set a card`;
        case "activate": return `${who(e.side)} activated ${name(e.code)} (chain link ${e.link})`;
        case "negated": return `Chain link ${e.link} was negated`;
        case "attack": {
            const a = e.attacker ? cards.get(e.attacker) : undefined, t = e.target ? cards.get(e.target) : undefined;
            return `${a?.code ? name(a.code) : "A monster"} attacked ${t ? (t.code ? name(t.code) : "a Set monster") : "directly"}`;
        }
        case "declare": {
            const what = e.code ? name(e.code) : e.text;
            return `${e.side === "me" ? "You declared" : `${view.opp.name} declared`} ${e.what === "number" ? `the number ${what}` : what}`;
        }
        case "reveal": {
            const list = e.codes.length ? `: ${e.codes.map(name).join(", ")}` : "";
            return `${revealWords(e, view.opp.name)}${list}`;
        }
        case "random": {
            const picked = e.uids.map((u) => cards.get(u)).filter((c): c is NonNullable<typeof c> => !!c);
            return `Picked at random: ${picked.length ? picked.map((c) => (c.code ? name(c.code) : "a card")).join(", ") : `${e.uids.length} card${e.uids.length === 1 ? "" : "s"}`}`;
        }
        case "attack-negated": {
            const a = e.attacker ? cards.get(e.attacker) : undefined;
            return `${a?.code ? `${name(a.code)}'s` : "The"} attack was negated`;
        }
        case "destroyed": return `${name(e.code)} was ${e.how === "tribute" ? "Tributed" : e.how === "material" ? "used as material" : e.how === "sent" ? "sent to the Graveyard" : "destroyed"}`;
        case "move":
            if (e.to === "hand" && e.from !== "deck") return `${e.code ? name(e.code) : "A card"} went back to ${e.side === "me" ? "your" : "their"} hand`;
            if (e.to === "hand") return e.code ? `${name(e.code)} was added to ${e.side === "me" ? "your" : "their"} hand` : null;
            if (e.to === "banished") return `${e.code ? name(e.code) : "A card"} was banished`;
            if (e.to === "grave" && (e.from === "hand" || e.from === "deck")) return `${name(e.code)} was sent to the Graveyard`;
            return null;
        case "damage": return `${who(e.side)} took ${e.amount} damage`;
        case "pay": return `${who(e.side)} paid ${e.amount} LP`;
        case "recover": return `${who(e.side)} gained ${e.amount} LP`;
        case "lp": return `${e.side === "me" ? "Your" : `${view.opp.name}'s`} Life Points became ${e.lp} (from ${e.was})`;
        case "win": return e.side ? `${who(e.side)} won: ${e.reason}` : `A draw: ${e.reason}`;
        default: return null;
    }
}

/** What a reveal is, in words: who shows what to whom ("Practice Bot reveals from the top of the Deck"). */
function revealWords(r: { side: Side; by: Side | null; from: string; count: number }, rival: string): string {
    const n = `${r.count} card${r.count === 1 ? "" : "s"}`;
    const deck = r.from === "deck" ? " from the top of the Deck" : r.from === "hand" ? " from the hand" : "";
    if (r.by === null) return `${r.side === "me" ? "You reveal" : `${rival} reveals`} ${n}${deck}`;
    if (r.by === r.side) return r.side === "me" ? `You look at ${n}${deck}` : `${rival} looks at ${n} of their own`;
    return r.by === "me" ? `${rival} shows you ${n}${deck}` : `You show ${rival} ${n}${deck}`;
}
