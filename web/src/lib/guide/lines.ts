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
import setNamesJson from "@/data/guide/set-names.json";
import type { DuelModeId, RuleEra } from "@ygo/shared";

export type Mood = "neutral" | "happy" | "sad";
/** A button on his tablet: where the line leads (the tour's "take me there"), or something to do. */
export type Go = { label: string; href?: string; run?: () => void };
/**
 * `target`: a CSS selector for what he points at while the line is up (the welcome's spotlight).
 * `card`: the card the line is about; it's ringed wherever it shows in a list on the page.
 * `go`: a button under his words. `tour`: which step of the first-run tour this is.
 * `here`: it's only for the screen it's said on. `once`: news for the run with this id, given once.
 * `links`: stretches of `text` that are links (a set he names: its card list).
 */
export type Line = { key: string; text: string; mood: Mood; priority: number; target?: string; card?: number; go?: Go; tour?: { step: number; of: number }; links?: Link[]; here?: boolean; once?: string };
/** `length` characters of a line's text from `at`, leading to `href`. */
export type Link = { at: number; length: number; href: string };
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

/** Set code → its name (scripts/guide/build.mjs), for a set he names. */
const SET_NAMES = setNamesJson as Record<string, string>;
/** A set's card list, by its place on the timeline. */
export const setListHref = (index: number) => `/packs?set=${index}&list=1`;
const COUNT = ["", "", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
/** How far off a set is, said loosely: "next set", "in two sets". */
const soon = (away: number) => (away === 1 ? "next set" : `in ${COUNT[away] ?? away} sets`);

export type Said = { text: string; links: Link[] };
/**
 * A written line as he says it at `stage`. A note may name a card that isn't out yet as long as it
 * says when it comes, with one of two marks: `{set:DB}` is that set's name, linked to its card list;
 * `{when:DB}` is how far off it is from where the player stands ("next set", "in six sets";
 * `{When:DB}` to open a sentence). Once that set is here the line no longer holds: null.
 */
export function resolve(raw: string, stage: number): Said | null {
    const links: Link[] = [];
    let text = "";
    let from = 0;
    for (const mark of raw.matchAll(/\{(set|when|When):(\w+)\}/g)) {
        const [whole, kind, code] = mark as unknown as [string, string, string];
        const index = TIMELINE.indexOf(code);
        if (index === -1 || index <= stage) return null;
        text += raw.slice(from, mark.index);
        if (kind === "set") {
            const name = SET_NAMES[code] ?? code;
            links.push({ at: text.length, length: name.length, href: setListHref(index) });
            text += name;
        } else {
            const phrase = soon(index - stage);
            text += kind === "When" ? phrase[0]!.toUpperCase() + phrase.slice(1) : phrase;
        }
        from = mark.index + whole.length;
    }
    return { text: text + raw.slice(from), links };
}
const linked = (said: Said) => (said.links.length ? { links: said.links } : {});

/** His lines on a card that still hold at `stage`, as he'd say them there; null if none do. */
const notesAt = (name: string, stage: number): Said[] | null => {
    const note = CARD_LINES.get(name);
    if (!note || stage > note.last) return null;
    const said = note.lines.map((l) => resolve(l, stage)).filter((s): s is Said => s !== null);
    return said.length ? said : null;
};

/** One of `options`, varied by `seed` so the same moment doesn't always get the same words. */
function pick<T>(options: readonly T[], seed: number): T {
    return options[Math.abs(seed) % options.length]!;
}
const fill = (text: string, vars: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

/** Yugi's own words on a card: his note, if he has one that still holds at this stage. */
export function cardText(card: GuideCard, stage: number, seed = 0): string | null {
    return cardSaid(card, stage, seed)?.text ?? null;
}
/** The same, with the links in it. */
function cardSaid(card: GuideCard, stage: number, seed = 0): Said | null {
    const notes = notesAt(card.name, stage);
    return notes ? pick(notes, seed) : null;
}

/** Looking at a card in a list or close-up. */
export function cardTip(card: GuideCard, stage: number, seed = 0): Line | null {
    const said = cardSaid(card, stage, seed);
    return said ? { key: `card:${card.id}`, text: said.text, mood: "neutral", priority: PRIORITY.tip, card: card.id, ...linked(said) } : null;
}

const RARITY_RANK = ["Ghost Rare", "Ultimate Rare", "Secret Rare", "Ultra Rare", "Super Rare", "Rare", "Short Print", "Common"];
const rarityRank = (c: GuideCard) => {
    const i = RARITY_RANK.indexOf(c.rarity ?? "Common");
    return i === -1 ? RARITY_RANK.length : i;
};
const byRarity = (a: GuideCard, b: GuideCard) => rarityRank(a) - rarityRank(b);

/**
 * Opening a set's card list. Before you own any of it: what the set brings. After: a
 * card from it you already have, or one you're still missing. `more`: the player can open more
 * of its packs (a set's packs open once, except for guests), so "keep opening" makes sense.
 */
export function setDetails(setCode: string, setName: string, cards: GuideCard[], owned: (id: number) => number, stage: number, seed = 0, more = true): Line | null {
    const note = NOTES[setCode];
    const anyOwned = cards.some((c) => owned(c.id) > 0);
    const noted = cards.filter((c) => notesAt(c.name, stage)).sort(byRarity);
    let said: Said | null = null;
    /** The card he picked to talk about, ringed in the list. */
    let about: GuideCard | undefined;
    if (!anyOwned) {
        const intro = (note?.intro ?? []).map((l) => resolve(l, stage)).filter((s): s is Said => s !== null);
        if (intro.length) said = pick(intro, seed);
    } else {
        const have = noted.filter((c) => owned(c.id) > 0);
        const missing = noted.filter((c) => owned(c.id) === 0);
        if (have.length && (seed % 2 === 0 || !missing.length)) {
            about = pick(have.slice(0, 3), seed);
            said = cardSaid(about, stage, seed);
        } else if (missing.length) {
            const lines = [...(more ? ["No {name} yet... it's in here somewhere. Keep opening!"] : []), "Still looking for {name}? The heart of the cards will bring it!"];
            about = pick(missing.slice(0, 3), seed);
            said = { text: fill(pick(lines, seed), { name: about.name }), links: [] };
        }
    }
    if (!said || said.text.length > 140) return null;
    return { key: `details:${setCode}:${anyOwned ? "owned" : "new"}`, text: said.text, mood: "neutral", priority: PRIORITY.details, here: true, ...(about ? { card: about.id } : {}), ...linked(said) };
}

/** `allowed`: how many the banlist of the run's set lets a deck hold (three when it isn't on it). */
export type HaulCard = GuideCard & { isNew: boolean; copies: number; allowed?: number };

const ORDINAL = ["", "", "second", "third"];

/** A second or third copy of a card a good deck runs more than one of (MULTIPLES), with why it matters; nothing on one the banlist keeps out of the deck. */
export function copyLine(card: HaulCard, stage: number, seed = 0): Line | null {
    const m = MULTIPLES[card.name];
    if (!m || card.copies < 2 || card.copies > Math.min(m.want, card.allowed ?? 3) || stage > lastStage(m.until)) return null;
    const head = card.copies === m.want && m.want > 2 ? pick(["That's {n} {name}, a full set!", "Your {nth} {name}!"], seed) : pick(["A {nth} {name}!", "Another {name}!"], seed);
    const text = `${fill(head, { name: card.name, n: card.copies, nth: ORDINAL[card.copies] ?? "" })} ${m.why}`;
    return { key: `copy:${card.id}:${card.copies}`, text, mood: "happy", priority: PRIORITY.pull, card: card.id };
}

/**
 * A card just flipped face up: a word on it if it's new to you and worth one, or on a
 * copy that makes your deck better (copyLine). A repeat of anything else gets nothing.
 */
export function pullLine(card: HaulCard, stage: number, seed = 0): Line | null {
    if (!card.isNew) return copyLine(card, stage, seed);
    const said = cardSaid(card, stage, seed);
    return said ? { key: `pull:${card.id}`, text: said.text, mood: "happy", priority: PRIORITY.pull, card: card.id, ...linked(said) } : null;
}

/** Super Rare or better: no "quiet packs" with one of these in them, even if he has no story about it. */
const isBigPull = (c: GuideCard) => !["Rare", "Short Print", "Common"].includes(c.rarity ?? "Common");

/**
 * The haul, once it's all laid out: his words on up to three of its best cards (the
 * rarest new ones first), leaving out any he already talked about as they flipped. If
 * there's nothing to say, nothing rare came out and he said nothing while you flipped, a word of comfort.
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
    if (!lines.length && !alreadySaid.size && !cards.some(isBigPull)) {
        const quiet = [
            "No big pulls this time... but every card counts. Let's see what we can build!",
            "Not much luck in these packs. Don't worry, the next ones could be different!",
            "Hmm, quiet packs. Sometimes the heart of the cards makes us wait.",
        ];
        lines.push({ key: `quiet:${cards.map((c) => c.id).join(",")}`, text: pick(quiet, seed), mood: "neutral", priority: PRIORITY.pull, here: true });
    }
    return lines;
}

/** After a duel's result is booked (in duo: once both have confirmed it). In solo the opponent is the set; in duo it's the rival. No `next`: the road ends here. `seed`: count the wins (or losses) before it, and the wordings take turns. `streak` counts this result: +3 is a third win in a row. */
export function resultLine(won: boolean, o: { mode: "solo" | "duo"; rival?: string; streak: number; next?: string; seed?: number }): Line {
    const seed = o.seed ?? 0;
    const vars = { rival: o.rival ?? "your rival", next: o.next ?? "", n: Math.abs(o.streak) };
    const duo = o.mode === "duo";
    let lines: string[];
    if (won) {
        lines = duo
            ? o.streak >= 3
                ? ["{n} wins in a row against {rival}! The wheel is yours to spin."]
                : ["You beat {rival}! It's confirmed, so the wheel is yours to spin.", "That's one for us, and {rival} can't back out now! Go on, spin the wheel!"]
            : !o.next
              ? ["We did it! That was the last set on the road. Go on, spin the wheel!"]
            : o.streak >= 3
              ? ["{n} wins in a row! The heart of the cards is really with you. On to {next}!"]
              : ["We did it! {next} is open now. Let's see what it brings!", "That's the game! Spin the wheel, then on to {next}!"];
    } else {
        lines = duo
            ? o.streak <= -2
                ? ["{rival} got us again... Let's look at your deck together before the rematch."]
                : ["{rival} took this one. We'll get them back! Your pity packs are waiting.", "Good duel, even if {rival} won. Let's open those pity packs!"]
            : o.streak <= -2 && o.next
              ? ["{n} losses in a row... let's look at your deck together before {next}."]
              : ["We'll get them next time. Three pity packs are waiting for you.", "Don't give up! Every loss teaches us something. Your pity packs are ready."];
    }
    const text = fill(pick(lines, seed), vars);
    return { key: `result:${text}`, text, mood: won ? "happy" : "sad", priority: PRIORITY.result };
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

/** The same rules when they came in on an earlier set, for a run that starts under them: nothing "changed with this set". */
const RULES_ALREADY: Partial<Record<DuelModeId, string>> = {
    MR2: "A word on the rules here: a monster's Ignition Effect can't jump in right after its Summon.",
    MR3: "A word on the rules here: whoever goes first doesn't draw on turn one.",
    MR4: "We duel by the Link rules: Extra Deck monsters go to an Extra Monster Zone, or a zone a Link Monster points to.",
};

/** `run`: the run they're for, which hears them once. `changed`: this set brought them in. */
export function ruleLines(era: RuleEra, { run, changed = true }: { run?: string; changed?: boolean } = {}): Line[] {
    const [first, ...rest] = RULE_LINES[era.id];
    return [(!changed && RULES_ALREADY[era.id]) || first!, ...rest].map((text, i) => ({ once: run, key: `rules:${era.id}:${i}`, text, mood: "neutral" as const, priority: PRIORITY.pull }));
}

/**
 * Cards you own whose errata takes effect with this set (from the errata dates in @ygo/shared):
 * same cards in the binder, read and played by their new text from now on.
 */
export function errataLine(names: string[], run?: string): Line | null {
    if (!names.length) return null;
    const list = names.length === 1 ? names[0]! : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]}, ${names[1]} and ${names.length - 2} more`;
    const text = names.length === 1
        ? `Heads up: ${list} got errata with this set. Your copies play by the new text from now on!`
        : `Errata day! ${list} play by their new text from this set on. Same cards, new rules!`;
    return { key: `errata:${names.join(",")}`, once: run, text, mood: "neutral", priority: PRIORITY.pull };
}
