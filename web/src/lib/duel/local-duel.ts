import type { DuelMatchView, DuelOnDevice, DuelServerMessage, DuelState } from "@ygo/shared";
import { lesson } from "@ygo/duel/tutorial";
import { recordDeviceAnswers, type DuelConnection } from "@/lib/duel-client";
import type { FromWorker, ToWorker } from "./duel.worker";

/*
 * A practice game against the bot, played on this device (duel.worker.ts runs the engine and the
 * bot). It looks to the duel screen like the server's live socket: answers go in, states come
 * out. The answers are sent to the server to keep as the game goes; at its end, the result too.
 */

const HOST = process.env.NEXT_PUBLIC_IMAGE_HOST ?? "";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The tab's one duel worker, for all its games: each holds a WASM engine of hundreds of MB, and a
 * tab that started one a game ran out of memory within a few games.
 */
let shared: Worker | null = null;
/** Openings of games so far, to tell one from the next (see FromWorker). */
let opened = 0;
function duelWorker(): Worker {
    if (shared) return shared;
    const w = new Worker(new URL("./duel.worker.ts", import.meta.url), { type: "module" });
    // A worker that failed outright is replaced for the next game.
    w.addEventListener("error", () => {
        if (shared === w) shared = null;
    });
    return (shared = w);
}

export function connectLocalDuel(
    duelId: string,
    device: DuelOnDevice,
    match: DuelMatchView | undefined,
    onMessage: (m: DuelServerMessage) => void,
    onError: (message: string) => void,
    /** The tutorial's duel: each question with only the lesson's move in it, and nothing for the server to keep. */
    taught = false,
): DuelConnection {
    const worker = duelWorker();
    const conn = ++opened;
    const send = (m: ToWorker) => worker.postMessage(m);
    let last: DuelState | null = null;
    const show = (state: DuelState, frames: DuelServerMessage["frames"] = []) => onMessage({ type: "state", frames, state: match ? { ...state, match } : state });

    // The answers as the device has them, how many the server has kept, and from where they changed since.
    let all = [...device.answers];
    let kept = all.length;
    let changedFrom = Number.POSITIVE_INFINITY;
    let end: { winner: "me" | "opp" | null; reason: string } | undefined;
    let sending = false;
    async function upload() {
        if (sending) return;
        sending = true;
        try {
            // (Answers still on their way are sent even after the screen is left.)
            for (let failures = 0; changedFrom !== Number.POSITIVE_INFINITY || end; ) {
                const from = Math.min(kept, changedFrom), upto = all.length, ending = end;
                changedFrom = Number.POSITIVE_INFINITY;
                end = undefined;
                try {
                    const res = await recordDeviceAnswers(duelId, { from, answers: all.slice(from, upto), ...(ending ? { end: ending } : {}) });
                    kept = upto;
                    failures = 0;
                    // Booked: the match has moved on (the next game, or its result), for the screen to offer.
                    if (ending && res.match) {
                        match = res.match;
                        if (last) show(last);
                    }
                } catch {
                    changedFrom = Math.min(changedFrom, from);
                    end ??= ending;
                    if (++failures >= 5) return onError("Your answers couldn't be saved: check your connection.");
                    await sleep(1000 * 2 ** failures);
                }
            }
        } finally {
            sending = false;
        }
    }

    const onWorker = (event: MessageEvent<FromWorker>) => {
        const m = event.data;
        // (A message about the game before this one, or an earlier opening of this one, still on its way.)
        if (m.duelId !== duelId || m.conn !== conn) return;
        if (m.type === "state") {
            let state = m.state;
            const p = state.prompt;
            if (taught && p) {
                const at = lesson(p, state.view);
                if (at) state = { ...state, prompt: at.prompt };
                else if (p.kind === "chain" && p.pass !== null) {
                    // A moment the lesson has nothing to say about.
                    send({ type: "answer", seq: state.seq, answer: { kind: "choice", id: p.pass } });
                    state = { ...state, prompt: null };
                }
            }
            last = state;
            show(state, m.frames);
        } else if (m.type === "answers") {
            if (taught) return;
            all = [...all.slice(0, m.from), ...m.answers];
            changedFrom = Math.min(changedFrom, m.from);
            if (m.end) end = m.end;
            void upload();
        } else onError(m.message);
    };
    const onFailure = (event: ErrorEvent) => onError(event.message || "The duel engine failed to start");
    worker.addEventListener("message", onWorker);
    worker.addEventListener("error", onFailure);
    send({ type: "open", base: HOST.startsWith("/") ? location.origin + HOST : HOST, // (in full: the worker starts from a blob, which has no address of its own)
        duelId, conn, device, botDir: `${location.origin}${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/bot` });

    return {
        answer: (seq, answer) => send({ type: "answer", seq, answer }),
        back: (seq) => send({ type: "back", seq }),
        concede: () => send({ type: "concede" }),
        // Only against a rival.
        callOff: () => undefined,
        close() {
            worker.removeEventListener("message", onWorker);
            worker.removeEventListener("error", onFailure);
            send({ type: "close" });
        },
    };
}
