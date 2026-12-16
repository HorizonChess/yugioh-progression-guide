/**
 * What Yugi says. Card lines come only from the hand-written notes in
 * data/guide/sets.json: the cards that mattered in real decks of the era (staples,
 * the beatsticks tournaments actually played), and cards he remembers from his own,
 * Kaiba's and Joey's duels. Every card a note names is checked against its set by
 * scripts/guide/build.mjs, and claims about the card pool are checked against that
 * stage's real pool. Every function is pure: it returns a line, or null when there's
 * nothing worth saying (he'd rather stay quiet than comment on every card).
 */
import notesJson from "@/data/guide/sets.json";
import timelineJson from "@/data/guide/timeline.json";
import type { DuelModeId, RuleEra } from "@ygo/shared";

export type Mood = "neutral" | "happy" | "sad";
/** A button on his tablet: where the line leads (the tour's "take me there"), or something to do. */
export type Go = { label: string; href?: string; run?: () => void };
/**
 * `target`: a CSS selector for what he points at while the line is up (the welcome's spotlight).
 * `card`: the card the line is about; it's ringed wherever it shows in a list on the page.
 * `go`: a button under his words. `tour`: which step of the first-run tour this is.
 */
export type Line = { key: string; text: string; mood: Mood; priority: number; target?: string; card?: number; go?: Go; tour?: { step: number; of: number } };
export type GuideCard = { id: number; name: string; rarity?: string };

/** Lines on a card; with `until` (a set code) they're only said up to that set, as a card's worth depends on what's out by then. */
type CardNote = string[] | { lines: string[]; until?: string };
type Note = { intro?: string[]; cards?: Record<string, CardNote> };
/** A card worth running more than one copy of, and why (deck-building theory, not taste). */
type Multiple = { want: number; why: string; until?: string };

const NOTES = notesJson as unknown as Record<string, Note>;
const MULTIPLES = (notesJson as unknown as { _multiples: Record<string, Multiple> })._multiples;

/** Priorities: a result beats a pull, a pull beats a tip. */
export const PRIORITY = { tip: 1, details: 2, pull: 3, result: 4 } as const;

/** The timeline's set codes in order (scripts/guide/build.mjs), to place an `until`. */
const TIMELINE = timelineJson as string[];
/** The last stage a note holds at (forever without `until`). */
const lastStage = (until?: string) => (until ? TIMELINE.indexOf(until) : Infinity);

/** card name → its lines and the last stage they hold at, over every set's notes (names joined by " | " share lines). */
const CARD_LINES = new Map<string, { lines: string[]; last: number }>();
for (const [code, note] of Object.entries(NOTES)) {
    if (code.startsWith("_")) continue;
    for (const [names, entry] of Object.entries(note.cards ?? {})) {
        const { lines, until } = Array.isArray(entry) ? { lines: entry, until: undefined } : entry;
        for (const name of names.split(" | ")) CARD_LINES.set(name, { lines, last: lastStage(until) });
    }
}
/** His lines on a card, if they still hold at `stage`. */
const notesAt = (name: string, stage: number) => {
    const note = CARD_LINES.get(name);
    return note && stage <= note.last ? note.lines : null;
};

/** One of `options`, varied by `seed` so the same moment doesn't always get the same words. */
function pick<T>(options: readonly T[], seed: number): T {
    return options[Math.abs(seed) % options.length]!;
}
const fill = (text: string, vars: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

/** Yugi's own words on a card: his note, if he has one that still holds at this stage. */
export function cardText(card: GuideCard, stage: number, seed = 0): string | null {
    const notes = notesAt(card.name, stage);
    return notes ? pick(notes, seed) : null;
}

/** Looking at a card in a list or close-up. */
export function cardTip(card: GuideCard, stage: number, seed = 0): Line | null {
    const text = cardText(card, stage, seed);
    return text ? { key: `card:${card.id}`, text, mood: "neutral", priority: PRIORITY.tip, card: card.id } : null;
}

const RARITY_RANK = ["Ghost Rare", "Ultimate Rare", "Secret Rare", "Ultra Rare", "Super Rare", "Rare", "Short Print", "Common"];
const rarityRank = (c: GuideCard) => {
    const i = RARITY_RANK.indexOf(c.rarity ?? "Common");
    return i === -1 ? RARITY_RANK.length : i;
};
const byRarity = (a: GuideCard, b: GuideCard) => rarityRank(a) - rarityRank(b);

/**
 * Opening a set's card list. Before you own any of it: what the set brings. After: a
 * card from it you already have, or one you're still missing.
 */
export function setDetails(setCode: string, setName: string, cards: GuideCard[], owned: (id: number) => number, stage: number, seed = 0): Line | null {
    const note = NOTES[setCode];
    const anyOwned = cards.some((c) => owned(c.id) > 0);
    const noted = cards.filter((c) => notesAt(c.name, stage)).sort(byRarity);
    let text: string | null = null;
    /** The card he picked to talk about, ringed in the list. */
    let about: GuideCard | undefined;
    if (!anyOwned) {
        if (note?.intro?.length) text = pick(note.intro, seed);
    } else {
        const have = noted.filter((c) => owned(c.id) > 0);
        const missing = noted.filter((c) => owned(c.id) === 0);
        if (have.length && (seed % 2 === 0 || !missing.length)) {
            about = pick(have.slice(0, 3), seed);
            text = cardText(about, stage, seed);
        } else if (missing.length) {
            const lines = ["No {name} yet... it's in here somewhere. Keep opening!", "Still looking for {name}? The heart of the cards will bring it!"];
            about = pick(missing.slice(0, 3), seed);
            text = fill(pick(lines, seed), { name: about.name });
        }
    }
    if (!text || text.length > 140) return null;
    return { key: `details:${setCode}:${anyOwned ? "owned" : "new"}`, text, mood: "neutral", priority: PRIORITY.details, ...(about ? { card: about.id } : {}) };
}

export type HaulCard = GuideCard & { isNew: boolean; copies: number };

/** A card he'd talk about when it turns up: one he has a note on that still holds. */
const worthSaying = (c: GuideCard, stage: number): boolean => notesAt(c.name, stage) !== null;

const ORDINAL = ["", "", "second", "third"];

/** A second or third copy of a card a good deck runs more than one of (MULTIPLES), with why it matters. */
export function copyLine(card: HaulCard, stage: number, seed = 0): Line | null {
    const m = MULTIPLES[card.name];
    if (!m || card.copies < 2 || card.copies > m.want || stage > lastStage(m.until)) return null;
    const head = card.copies === m.want && m.want > 2 ? pick(["That's {n} {name}, a full set!", "Your {nth} {name}!"], seed) : pick(["A {nth} {name}!", "Another {name}!"], seed);
    const text = `${fill(head, { name: card.name, n: card.copies, nth: ORDINAL[card.copies] ?? "" })} ${m.why}`;
    return { key: `copy:${card.id}:${card.copies}`, text, mood: "happy", priority: PRIORITY.pull, card: card.id };
}

/**
 * A card just flipped face up: a word on it if it's new to you and worth one, or on a
 * copy that makes your deck better (copyLine). A repeat of anything else gets nothing.
 */
export function pullLine(card: HaulCard, stage: number, seed = 0): Line | null {
    if (card.isNew) return worthSaying(card, stage) ? { key: `pull:${card.id}`, text: cardText(card, stage, seed)!, mood: "happy", priority: PRIORITY.pull, card: card.id } : null;
    return copyLine(card, stage, seed);
}

/**
 * The haul, once it's all laid out: his words on up to three of its best cards (the
 * rarest new ones first), leaving out any he already talked about as they flipped. If
 * there's nothing to say and he said nothing while you flipped, a word of comfort.
 */
export function haulLines(cards: HaulCard[], stage: number, seed = 0, alreadySaid: ReadonlySet<number> = new Set()): Line[] {
    const lines: Line[] = [];
    const done = new Set(alreadySaid);
    const ordered = [...cards].sort((a, b) => Number(b.isNew) - Number(a.isNew) || Number(CARD_LINES.has(b.name)) - Number(CARD_LINES.has(a.name)) || byRarity(a, b));
    for (const card of ordered) {
        if (lines.length === 3) break;
        if (done.has(card.id)) continue;
        const line = pullLine(card, stage, seed + lines.length);
        if (line) {
            lines.push(line);
            done.add(card.id);
        }
    }
    if (!lines.length && !alreadySaid.size) {
        const quiet = [
            "No big pulls this time... but every card counts. Let's see what we can build!",
            "Not much luck in these packs. Don't worry, the next ones could be different!",
            "Hmm, quiet packs. Sometimes the heart of the cards makes us wait.",
        ];
        lines.push({ key: `quiet:${cards.map((c) => c.id).join(",")}`, text: pick(quiet, seed), mood: "neutral", priority: PRIORITY.pull });
    }
    return lines;
}

/** After recording a duel. In solo the opponent is the set; in duo it's the rival. `streak` counts this result: +3 is a third win in a row. */
export function resultLine(won: boolean, o: { mode: "solo" | "duo"; rival?: string; streak: number; next?: string; seed?: number }): Line {
    const seed = o.seed ?? 0;
    const vars = { rival: o.rival ?? "your rival", next: o.next ?? "the next set", n: Math.abs(o.streak) };
    const duo = o.mode === "duo";
    let lines: string[];
    if (won) {
        lines = duo
            ? o.streak >= 3
                ? ["{n} wins in a row against {rival}! Once they confirm, the wheel is yours."]
                : ["You beat {rival}! Once they confirm it, the wheel is yours to spin.", "That's one for us! Now {rival} has to confirm it... no backing out!"]
            : o.streak >= 3
              ? ["{n} wins in a row! The heart of the cards is really with you. On to {next}!"]
              : ["We did it! {next} is open now. Let's see what it brings!", "That's the game! Spin the wheel, then on to {next}!"];
    } else {
        lines = duo
            ? o.streak <= -2
                ? ["{rival} got us again... Let's look at your deck together before the rematch."]
                : ["{rival} took this one. We'll get them back! Your pity packs are waiting.", "Good duel, even if {rival} won. Let's open those pity packs!"]
            : o.streak <= -2
              ? ["{n} losses in a row... let's look at your deck together before {next}."]
              : ["We'll get them next time. Three pity packs are waiting for you.", "Don't give up! Every loss teaches us something. Your pity packs are ready."];
    }
    return { key: `result:${won}:${seed}`, text: fill(pick(lines, seed), vars), mood: won ? "happy" : "sad", priority: PRIORITY.result };
}

/** A duo result reported, waiting on the rival. */
export function waitingLine(rival: string, seed = 0): Line {
    const lines = ["Now we wait for {rival} to confirm. No peeking at their face!", "Sent! {rival} just has to confirm it."];
    return { key: `waiting:${seed}`, text: fill(pick(lines, seed), { rival }), mood: "neutral", priority: PRIORITY.result };
}

/**
 * The rules of the duel, as the series reaches a set where they change (and on the first duel of
 * all, the old rules it starts under). Facts from RULE_ERAS in @ygo/shared, which the server's
 * engine plays by; nothing here is about a card.
 */
const RULE_LINES: Record<DuelModeId, string[]> = {
    MR1: [
        "We duel by the old rules here: whoever goes first still draws on turn one!",
        "And only one Field Spell can be face-up on the whole field. Play a new one and the old one goes.",
    ],
    MR2: [
        "The rules changed with this set! A monster's Ignition Effect can't jump in right after its Summon anymore.",
        "So your opponent gets the first chance to answer a Summon. Watch for Trap Hole!",
    ],
    MR3: [
        "New rules from this set on! Whoever goes first doesn't draw on turn one anymore.",
        "And each of us can keep our own Field Spell now. Pendulum Zones join the field too!",
    ],
    MR4: [
        "The Link rules start here: Extra Deck monsters go to an Extra Monster Zone, or a zone a Link Monster points to.",
    ],
};

export function ruleLines(era: RuleEra): Line[] {
    return RULE_LINES[era.id].map((text, i) => ({ key: `rules:${era.id}:${i}`, text, mood: "neutral" as const, priority: PRIORITY.pull }));
}

/**
 * Cards you own whose errata takes effect with this set (from the errata dates in @ygo/shared):
 * same cards in the binder, read and played by their new text from now on.
 */
export function errataLine(names: string[]): Line | null {
    if (!names.length) return null;
    const list = names.length === 1 ? names[0]! : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]}, ${names[1]} and ${names.length - 2} more`;
    const text = names.length === 1
        ? `Heads up: ${list} got errata with this set. Your copies play by the new text from now on!`
        : `Errata day! ${list} play by their new text from this set on. Same cards, new rules!`;
    return { key: `errata:${names.join(",")}`, text, mood: "neutral", priority: PRIORITY.pull };
}
