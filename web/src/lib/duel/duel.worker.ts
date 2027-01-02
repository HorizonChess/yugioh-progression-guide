/// <reference lib="webworker" />
import createCore, { type OcgResponse } from "ocgcore-wasm";
import { decodeAnswer as decode, encodeAnswer as encode } from "@ygo/duel/answers";
import type { DeviceAnswers, DuelAnswer, DuelFrame, DuelOnDevice, DuelState } from "@ygo/shared";
import { createEngine, type CardRow, type Engine } from "@ygo/duel/engine";
import { DuelSession, type DuelSetup, type Team } from "@ygo/duel/session";
import { botTuning } from "@ygo/duel/bot";
import { EventLog } from "@ygo/duel/net/events";
import { guessCards } from "@ygo/duel/bot-belief";
import { LookAhead } from "@ygo/duel/net/look-ahead";
import type { OnnxPolicy } from "@ygo/duel/net/policy";
import type { NetBot } from "@ygo/duel/net/netbot";
import { joeyAnswers } from "@ygo/duel/tutorial";
import { netBot, netPlays, lookAheadHere } from "./net-bot";

/** On the device the bot thinks beside the game's sound and animation: each decision at most this long (ms)... */
botTuning.budgetMs = 300;
/** ...and a frame's rest between decisions. */
const BREATHER_MS = 16;

/*
 * A practice game against the bot, played on this device: EDOPro's engine (WebAssembly) and the
 * bot run here, off the page's thread, with the same card scripts the server has (fetched from
 * storage). The page sends the player's answers and gets back what happened; the answers given
 * (the bot's too) go to the server to keep, so the game can be picked up again after a reload.
 *
 * One worker serves a tab's games one after another (a match's games, the next match): the engine
 * is loaded once, and each WASM engine is hundreds of MB, so a tab must never start a worker a game.
 */

export type ToWorker =
    /**
     * `conn`: which opening of the game this is; what the worker says back carries it. `botDir`: where
     * the trained bot's files are served (net-bot.ts).
     */
    | { type: "open"; base: string; duelId: string; conn: number; device: DuelOnDevice; botDir: string }
    | { type: "answer"; seq: number; answer: DuelAnswer }
    | { type: "back"; seq: number }
    | { type: "concede" }
    /** The game is left: its duel is let go. */
    | { type: "close" };

/**
 * Each names the game it's about (`duelId`) and the opening of it (`conn`): one left, or opened
 * again (a page reconnecting; React's development mode does it at once), may still have a message
 * on its way, and its frames shown again would play the opening draw twice.
 */
export type FromWorker = { duelId: string; conn: number } & (
    | { type: "state"; frames: DuelFrame[]; state: DuelState }
    /** The game's answers from `from` on (earlier ones past `from` are taken back), and how it ended once it's over. */
    | ({ type: "answers" } & DeviceAnswers)
    | { type: "error"; message: string }
);

type Unnamed<T> = T extends unknown ? Omit<T, "duelId" | "conn"> : never;
const post = (m: Unnamed<FromWorker>) => self.postMessage({ ...m, duelId, conn });

async function json<T>(url: string): Promise<T> {
    const res = await fetchAgain(url);
    if (!res.ok) throw new Error(`The duel engine's data didn't load (${res.status})`);
    return (await res.json()) as T;
}

let engine: Engine | null = null;
/** The engine's card rows (its cards.json), for the trained bot. */
let engineRows: Record<string, CardRow> = {};
let root = "";
/** Scripts at hand: name → text, or null for a card with none. */
const scripts = new Map<string, string | null>();
/** Card scripts the engine asked for that aren't at hand yet. */
const misses = new Set<string>();

/** The engine for a version of its data, loaded once (a game of another version loads that one). */
async function loadEngine(base: string, id: string): Promise<Engine> {
    if (engine && root === `${base}/engine/${id}`) return engine;
    root = `${base}/engine/${id}`;
    scripts.clear();
    const [rows, strings, libs, core] = await Promise.all([
        json<Record<string, CardRow>>(`${root}/cards.json`),
        json<{ system: Record<string, string>; victory: Record<string, string> }>(`${root}/strings.json`),
        json<Record<string, string>>(`${root}/libs.json`),
        createCore({ sync: true }),
    ]);
    for (const [name, text] of Object.entries(libs)) scripts.set(name, text);
    engineRows = rows;
    engine = createEngine({
        core, newCore: () => createCore({ sync: true }), version: id, rows, strings,
        readFile(name) {
            if (scripts.has(name)) return scripts.get(name);
            // Every library came with libs.json: one not there doesn't exist (as on the server).
            if (!/^c\d+\.lua$/.test(name)) return null;
            misses.add(name);
            return undefined;
        },
    });
    return engine;
}

/** A fetch tried again, waiting longer each time, when the connection fails or the host is too busy (429, 5xx): hundreds of small files, and one lost would cost the duel. */
async function fetchAgain(url: string) {
    for (let wait = 300; ; wait *= 3) {
        const last = wait > 8000;
        try {
            const res = await fetch(url);
            if (last || (res.status !== 429 && res.status < 500)) return res;
        } catch (e) {
            if (last) throw e;
        }
        await new Promise((next) => setTimeout(next, wait + Math.random() * 300));
    }
}

/** Fetches card scripts not at hand (a card with none is a 404). */
async function fetchScripts(names: Iterable<string>) {
    const wanted = [...new Set(names)].filter((n) => !scripts.has(n));
    for (let i = 0; i < wanted.length; i += 24) {
        await Promise.all(wanted.slice(i, i + 24).map(async (name) => {
            const res = await fetchAgain(`${root}/scripts/${name}`);
            if (res.ok) scripts.set(name, await res.text());
            else if (res.status === 404 || res.status === 403) scripts.set(name, null);
            else throw new Error(`A card script didn't load (${res.status})`);
        }));
    }
}

let duelId = "";
let conn = 0;
let setup: DuelSetup;
let team: Team = 0;
let session: DuelSession | null = null;
/** How many of the game's answers the page has been sent. */
let sent = 0;
/** The trained bot, when it plays this game (net-bot.ts), else null: the hand-made bot. */
let net: NetBot | LookAhead | null = null;

function build(answers: readonly OcgResponse[]) {
    session?.destroy();
    session = new DuelSession(engine!, setup, { pauseForBot: true });
    // (The trained bot remembers what it saw happen: its log follows the game from the start.)
    if (net) EventLog.attach(session);
    session.start(answers);
}

/** The trained bot's answer to the question the game stopped at, or null to let the hand-made bot answer it. */
async function netAnswer(): Promise<OcgResponse | null> {
    // (The tutorial's duel: Joey's moves are written down.)
    if (setup.stacked) return (session?.botQuestion && joeyAnswers(session.botQuestion.m, session.turn)) ?? null;
    const q = net && session?.botQuestion;
    if (!q) return null;
    try {
        return await net!.answer(q.m, session!, q.team, duelId);
    } catch (e) {
        console.warn("The trained bot failed on a question; the hand-made bot answers it.", e);
        return null;
    }
}

/**
 * Does `step` to the game; if the engine asked for a card script not at hand (a card an effect
 * brought in), fetches it and does the step again on the game rebuilt from before it.
 */
async function play(step: () => void) {
    const before = session ? [...session.answers] : null;
    for (let round = 0; ; round++) {
        misses.clear();
        step();
        if (!misses.size) return;
        if (round >= 3) throw new Error(`Card scripts missing: ${[...misses].join(", ")}`);
        await fetchScripts(misses);
        if (before) build(before);
    }
}

/**
 * Gets the hard bot's thinking ready while the game goes on: the scripts of the cards it may imagine in the player's hand (about
 * 600 small files, kept by the browser for good), all that looking for a win needs; then, for looking ahead, the net on the
 * graphics chip, tried on the bot's first question. Until then, or where either fails, the net plays without it.
 */
async function prepare(bot: LookAhead, dir: string) {
    const wins = bot.plain.wins!;
    bot.ready = wins.ready = false;
    try {
        await fetchScripts(guessCards().map((c) => `c${c}.lua`));
        wins.ready = true;
        console.info("The trained bot looks for wins from here.");
        while (!bot.sample && net === bot) await new Promise((r) => setTimeout(r, 200));
        const how = net === bot ? await lookAheadHere(dir, bot.policy as OnnxPolicy, () => bot.sample) : null;
        if (!how) return;
        bot.opts = how;
        bot.ready = true;
        console.info(how.turns ? `The trained bot looks ahead from here. (${how.k} moves, ${how.guesses} guesses)` : "The trained bot looks ahead a little from here.");
    } catch (e) {
        console.warn("The look-ahead's cards didn't load; the trained bot plays without it.", e);
    }
}

/** Whether the game was already over (and booked) when it was opened: then it's only looked at. */
let booked = false;

/** Tells the page what happened, and sends on the answers given since the last time (and the result, once it's over). */
function report(frames: DuelFrame[]) {
    const s = session!;
    const state = s.state(team, duelId);
    post({ type: "state", frames, state });
    if (booked) return;
    const end = state.result ? { winner: state.result.winner, reason: state.result.reason } : undefined;
    if (sent === s.answers.length && !end) return;
    post({ type: "answers", from: sent, answers: s.answers.slice(sent).map(encode), ...(end ? { end } : {}) });
    sent = s.answers.length;
    booked = !!end;
}

/**
 * The bot's decisions, one at a time, each shown as it's made: what came before (the player's
 * move) is already on the board while the bot thinks, and its turn plays out as it goes.
 */
async function think() {
    while (session?.botToThink) {
        // A message come in meanwhile (the game left, a concession) goes first; it thinks on after.
        // (A frame's rest between decisions, so a phone's sound and animation keep up.)
        await new Promise((r) => setTimeout(r, BREATHER_MS));
        if (inbox) return;
        const answer = await netAnswer();
        if (inbox) return;
        await play(() => session!.botThink(answer ?? undefined));
        report(session!.takeFrames(team));
    }
}

async function handle(m: ToWorker) {
    switch (m.type) {
        case "open": {
            session?.destroy();
            session = null;
            duelId = m.duelId;
            conn = m.conn;
            setup = m.device.setup as DuelSetup;
            team = m.device.team;
            booked = m.device.over;
            const e = await loadEngine(m.base, m.device.engine);
            const level = setup.botLevel ?? "normal";
            net = !setup.solo && !setup.stacked && setup.bots.some(Boolean) && netPlays(level) ? await netBot(m.botDir, engineRows, level, () => inbox > 0) : null;
            if (net instanceof LookAhead) void prepare(net, m.botDir);
            for (const [code, base] of Object.entries(m.device.learned)) e.learnAs(Number(code), base);
            const codes = [...setup.decks.flatMap((d) => [...d.main, ...d.extra]), ...Object.values(m.device.learned)];
            await fetchScripts(codes.map((c) => `c${c}.lua`));
            const answers = m.device.answers.map(decode);
            sent = answers.length;
            await play(() => build(answers));
            report(session!.framesOnConnect(team));
            await think();
            return;
        }
        case "close":
            session?.destroy();
            session = null;
            return;
        case "answer": {
            if (!session) return;
            const s = session;
            let ok = false;
            await play(() => {
                ok = session!.answer(team, m.seq, m.answer);
            });
            report(ok || s !== session ? session!.takeFrames(team) : []);
            await think();
            return;
        }
        case "back": {
            if (!session) return;
            const s = session;
            const answers = s.state(team, duelId).seq === m.seq ? s.backAnswers(team) : null;
            if (answers) {
                await play(() => build(answers));
                sent = Math.min(sent, answers.length);
            }
            report([]);
            await think();
            return;
        }
        case "concede":
            if (!session) return;
            session.concede(team);
            report(session.takeFrames(team));
            return;
    }
}

// One message at a time, in order.
let queue: Promise<unknown> = Promise.resolve();
/** Messages come in and not yet handled. */
let inbox = 0;
self.onmessage = (event: MessageEvent<ToWorker>) => {
    inbox++;
    queue = queue.then(() => {
        inbox--;
        return handle(event.data);
    }).catch((error: unknown) => {
        post({ type: "error", message: error instanceof Error ? error.message : String(error) });
    });
};
