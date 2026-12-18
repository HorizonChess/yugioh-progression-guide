// Checks Yugi's notes against the real card pool, and writes the timeline he reads them by.
//
//   node scripts/guide/build.mjs
//
// Writes src/data/guide/timeline.json: the timeline's set codes in order, so a note's
// "until" (a set code) can be compared with the player's stage.
//
// Checks src/data/guide/sets.json (the hand-written notes) and fails if:
//  - a note names a card that isn't printed in that set;
//  - an "until" isn't a timeline set, or comes before the set the note is in;
//  - a _multiples card isn't printed on the timeline;
//  - a line (with any wording it's used in) is over 140 characters;
//  - a line names a card that nobody can own yet at that set (a combo with a card from a later set)
//    without saying when it comes: {set:CODE} (the set's name, linked to its card list) or
//    {when:CODE} ("next set", "in six sets"), where CODE is the set the card first comes in;
//  - such a mark names a set that isn't later on the timeline.
// Also writes src/data/guide/set-names.json (set code → name), for the sets he names.
// Checks src/data/guide/arena.json (his lines in the Bots Arena) and fails if a duelist on the
// roster has no entry, a line is over 140 characters, or a card a duelist's lines name (their
// "cards") is missing from any of that duelist's lists (shared/src/duel/duelist-decks.json).
// For checking what a note claims about the pool at a stage, see pool.mjs.
import { readFileSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { poolAt, timeline } from "./pool.mjs";

const DATA = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "data", "guide");

const sets = await timeline();
const codes = sets.map((s) => s.set_code);
writeFileSync(join(DATA, "timeline.json"), JSON.stringify(codes) + "\n");
writeFileSync(join(DATA, "set-names.json"), JSON.stringify(Object.fromEntries(sets.map((s) => [s.set_code, s.set_name])), null, 1) + "\n");
console.log(`timeline.json: ${codes.length} sets`);

// Card names printed in each set that has notes.
const notes = JSON.parse(readFileSync(join(DATA, "sets.json"), "utf8"));
const noted = Object.keys(notes).filter((k) => !k.startsWith("_"));
const last = Math.max(...noted.map((c) => codes.indexOf(c)));
const printed = {};
const { pool } = await poolAt(Math.max(last, 0));
for (const code of noted) {
    const set = sets.find((s) => s.set_code === code);
    printed[code] = new Set([...pool.values()].filter((e) => e.firstSet === code || e.card.card_sets?.some((p) => p.set_name === set?.set_name)).map((e) => e.card.name));
}

const { pool: whole } = await poolAt(codes.length - 1);
let bad = 0;
const fail = (msg) => (console.log(`  ${msg}`), bad++);
const checkUntil = (where, until, from) => {
    if (until === undefined) return;
    const at = codes.indexOf(until);
    if (at === -1) fail(`${where}: until "${until}" isn't a timeline set`);
    else if (from !== undefined && at < from) fail(`${where}: until "${until}" is before the set it's in`);
};
// A line that says when a card comes: {set:CODE} is said as the set's name, {when:CODE} as how far off
// it is ("next set", "in six sets"), which changes as the player moves on (lib/guide/lines.ts: resolve).
const MARK = /\{(set|when|When):(\w+)\}/g;
const COUNT = ["", "", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const soon = (away) => (away === 1 ? "next set" : `in ${COUNT[away] ?? away} sets`);
const marksIn = (line) => [...line.matchAll(MARK)].map((m) => m[2]);
/** The longest a line gets, over every stage it can be said at (from its own set until the set it waits for). */
const longest = (line, at) => {
    const until = Math.min(...marksIn(line).map((c) => codes.indexOf(c)).filter((i) => i > at), at + 1);
    let most = 0;
    for (let stage = at; stage < until; stage++) {
        most = Math.max(most, line.replace(MARK, (_, kind, code) => (kind === "set" ? sets[codes.indexOf(code)]?.set_name ?? code : soon(codes.indexOf(code) - stage))).length);
    }
    return most;
};
for (const code of noted) {
    const note = notes[code];
    if (!codes.includes(code)) { fail(`${code}: not a timeline set`); continue; }
    for (const line of note.intro ?? []) if (longest(line, codes.indexOf(code)) > 140) fail(`${code}: intro over 140 characters: "${line.slice(0, 50)}…"`);
    for (const [names, entry] of Object.entries(note.cards ?? {})) {
        const { lines, until } = Array.isArray(entry) ? { lines: entry } : entry;
        for (const name of names.split(" | ")) if (!printed[code].has(name)) fail(`${code}: "${name}" isn't printed in ${code}`);
        for (const line of lines) if (longest(line, codes.indexOf(code)) > 140) fail(`${code}: over 140 characters: "${line.slice(0, 50)}…"`);
        checkUntil(`${code} "${names}"`, until, codes.indexOf(code));
    }
}
// Every card a line names (the combo it suggests, the card it answers) is in the pool by that set.
// Names that are also plain words in his lines are left alone.
const PLAIN = new Set(["Fusion", "Fine", "Honest", "Exchange", "Question", "Gamble", "Shift", "Reload", "Tornado", "Twister", "Parry", "Disarm", "Mountain", "Forest", "Yami", "Wasteland", "Umi", "Sogen", "Ceasefire"]);
const stageOf = new Map();
for (const e of whole.values()) stageOf.set(e.card.name, Math.min(e.firstStage, stageOf.get(e.card.name) ?? Infinity));
const byLength = [...stageOf.keys()].filter((n) => n.length >= 4 && !PLAIN.has(n)).sort((a, b) => b.length - a.length);
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, (ch) => "\\" + ch);
const namedIn = (line) => {
    const found = [];
    let rest = line;
    for (const name of byLength) {
        if (!rest.includes(name)) continue;
        const re = new RegExp(`(?<![A-Za-z])${esc(name)}(?![A-Za-z])`, "g");
        if (re.test(rest)) { found.push(name); rest = rest.replace(re, " "); }
    }
    return found;
};
for (const code of noted) {
    const at = codes.indexOf(code);
    const note = notes[code];
    // (A set named after one of its cards: its own name isn't a card he's naming.)
    const own = sets[at].set_name;
    const lines = [...(note.intro ?? []), ...Object.values(note.cards ?? {}).flatMap((e) => (Array.isArray(e) ? e : e.lines))];
    for (const line of lines) {
        const says = marksIn(line);
        for (const c of says) if (codes.indexOf(c) <= at) fail(`${code}: {…:${c}} isn't a later set on the timeline: "${line.slice(0, 50)}…"`);
        for (const name of namedIn(line.replace(MARK, " ").replaceAll(own, " "))) {
            const comes = stageOf.get(name);
            // Not out yet is fine once he says when it comes.
            if (comes > at && !says.includes(codes[comes])) fail(`${code}: "${name}" isn't out until ${codes[comes]}, and the line doesn't say so ({set:${codes[comes]}} or {when:${codes[comes]}}): "${line.slice(0, 50)}…"`);
        }
    }
}
// Cards worth several copies: printed in a noted set, and every wording fits.
const everywhere = new Set(Object.values(printed).flatMap((names) => [...names]));
for (const [name, m] of Object.entries(notes._multiples ?? {})) {
    if (!everywhere.has(name)) fail(`_multiples: "${name}" isn't printed in any noted set`);
    checkUntil(`_multiples "${name}"`, m.until);
    for (const head of [`That's 3 ${name}, a full set!`, `Your third ${name}!`, `A second ${name}!`, `Another ${name}!`]) {
        if (head.length + 1 + m.why.length > 140) fail(`_multiples: "${head} ${m.why.slice(0, 30)}…" is over 140 characters`);
    }
}
console.log(bad ? `${bad} problem(s) in sets.json` : "sets.json: every card is in its set, every line fits");

// The Bots Arena: each duelist's lines, and the cards they name, against that duelist's lists.
const arena = JSON.parse(readFileSync(join(DATA, "arena.json"), "utf8"));
const decks = JSON.parse(readFileSync(join(DATA, "..", "..", "..", "..", "shared", "src", "duel", "duelist-decks.json"), "utf8"));
const idsOf = (name) => [...whole.values()].filter((e) => e.card.name === name).flatMap((e) => [e.card.id, ...(e.card.card_images ?? []).map((i) => i.id)]);
const setsBad = bad;
bad = 0;
const roster = [...new Set(Object.keys(decks).map((k) => k.split(":")[0]))];
for (const id of [...roster, "bot", "solo"]) if (!arena.who[id]?.meet?.length) fail(`arena: nothing to say on meeting "${id}"`);
for (const [id, who] of Object.entries(arena.who)) {
    if (!roster.includes(id) && id !== "bot" && id !== "solo") fail(`arena: "${id}" isn't on the roster`);
    for (const line of [...who.meet, ...(who.won ?? []), ...(who.lost ?? [])]) if (line.length > 140) fail(`arena ${id}: over 140 characters: "${line.slice(0, 50)}…"`);
    for (const name of who.cards ?? []) {
        const ids = idsOf(name);
        if (!ids.length) fail(`arena ${id}: "${name}" isn't a card on the timeline`);
        if (!who.meet.some((l) => l.includes(name) || l.includes(name.split(" ")[0]))) fail(`arena ${id}: "${name}" is listed but no line names it`);
        for (const [key, deck] of Object.entries(decks)) {
            if (key.split(":")[0] === id && !ids.some((i) => deck.main.includes(i) || deck.extra.includes(i))) fail(`arena ${id}: "${name}" isn't in the ${key} list`);
        }
    }
}
console.log(bad ? `${bad} problem(s) in arena.json` : "arena.json: everyone on the roster has lines, every card named is in their lists");
bad += setsBad;
process.exit(bad ? 1 : 0);
