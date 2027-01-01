import * as ort from "onnxruntime-web/wasm";
import type { BotLevel } from "@ygo/shared";
import type { CardRow } from "@ygo/duel/engine";
import { loadNetData, setNetCardRows, useNetData } from "@ygo/duel/net/data";
import { LIGHT, LOOK_AHEAD, LookAhead, STRONG, type LookAheadOptions } from "@ygo/duel/net/look-ahead";
import { NetBot } from "@ygo/duel/net/netbot";
import type { Obs } from "@ygo/duel/net/obs";
import { OnnxPolicy } from "@ygo/duel/net/policy";
import { WIN_SEARCH, WinSearch } from "@ygo/duel/net/win-search";

/*
 * The bot, at every level: a neural net trained by self-play (the ygo-selfplay repo), run in the duel worker with
 * ONNX Runtime's WebAssembly build. Its files are the site's own (public/bot): the net (<name>.onnx),
 * its card data (<name>.bin, ygo-selfplay scripts/export-app-bot.ts), and the runtime (ort/, copied
 * there by scripts/copy-ort.mjs). They're fetched once, the first time a game against the bot starts; if any of
 * it fails (an old phone, no connection), the game goes on with the hand-made bot (bot.ts).
 */

/** The net playing: the one before it (taught-00240) taught for another round on the decks bot rivals build and on placed tournament decks. 52.6% ± 0.6 against it on rivals' decks, 56.1% ± 1.5 from set 82 on (duel/README.md). */
export const NET_BOT = "rivals-00001";

/**
 * How each level plays the same net. All make the move they rate best; the easier ones overlook some of their Spells and
 * Traps for a turn (duel/src/net/overlook.ts, `misses`: how likely), so they miss chances but don't make silly moves on purpose.
 * Hard also looks for a win this turn (win-search.ts, on any device), and looks ahead as far as the device can (lookAheadHere).
 */
export const NET_LEVELS: Record<BotLevel, { misses: number }> = {
    easy: { misses: 0.6 },
    normal: { misses: 0.25 },
    hard: { misses: 0 },
};

/** Whether the net plays this level (not the lab's own: the hand-made bot's `plain` and `expert`). */
export const netPlays = (level: string): level is BotLevel => level in NET_LEVELS;

let loading: Promise<OnnxPolicy | null> | null = null;
let model: ArrayBuffer | null = null;

/** Positions a look-ahead asks about at once (4 moves at 4 guesses), and the most milliseconds they may take: about 25 rounds make a decision. */
const TOGETHER = 16, TOGETHER_MS = 80;
/** The most milliseconds one position may take on the processor, for the light look-ahead (about 90 a decision) there. */
const ALONE_MS = 25;
/** The strong look-ahead: for a chip that answers TOGETHER this quickly, on a device with this much memory (GB; not every browser tells). */
const QUICK_MS = 25, ROOMY_GB = 8;
let gpu: Promise<number | null> | null = null;

/** The look-ahead this device can do in good time: the strong or the full one on a fast graphics chip, the light one on a fast enough processor, or none. */
export async function lookAheadHere(dir: string, policy: OnnxPolicy, sample: () => Obs | null): Promise<LookAheadOptions | null> {
    const chip = await speedUp(dir, policy, sample);
    if (chip !== null) return chip <= QUICK_MS && ((navigator as { deviceMemory?: number }).deviceMemory ?? 0) >= ROOMY_GB ? STRONG : LOOK_AHEAD;
    const obs = sample();
    if (!obs) return null;
    const ms: number[] = [];
    for (let i = 0; i < 6; i++) {
        const t0 = performance.now();
        await policy.evaluate([obs]);
        ms.push(performance.now() - t0);
    }
    return ms.sort((a, b) => a - b)[2]! <= ALONE_MS ? LIGHT : null;
}

/**
 * Puts the net on the graphics chip too, for the look-ahead's many positions at once: 0.8 ms each on a desktop's, where the processor takes
 * 9, with the same answers. How long it takes over TOGETHER (ms); null where there's none or it's too slow.
 */
function speedUp(dir: string, policy: OnnxPolicy, sample: () => Obs | null): Promise<number | null> {
    gpu ??= (async () => {
        try {
            const adapter = await (navigator as { gpu?: { requestAdapter(o: object): Promise<{ isFallbackAdapter?: boolean; info?: { isFallbackAdapter?: boolean } } | null> } }).gpu?.requestAdapter({ powerPreference: "high-performance" });
            const obs = sample();
            if (!adapter || adapter.isFallbackAdapter || adapter.info?.isFallbackAdapter || !model || !obs) return null;
            const fast = await import("onnxruntime-web/webgpu");
            fast.env.wasm.wasmPaths = `${dir}/ort/`;
            fast.env.wasm.numThreads = 1;
            const session = await fast.InferenceSession.create(new Uint8Array(model), { executionProviders: ["webgpu"], graphOptimizationLevel: "all" });
            const trial = new OnnxPolicy(NET_BOT, fast as never, session as never, policy.table), batch = new Array<Obs>(TOGETHER).fill(obs), ms: number[] = [];
            // (The first rounds prepare the chip's programs.)
            for (let i = 0; i < 6; i++) {
                const t0 = performance.now(), [got] = await trial.evaluate(batch);
                ms.push(performance.now() - t0);
                if (i) continue;
                const [right] = await policy.evaluate([obs]);
                if (!(Math.abs(got!.value - right!.value) < 0.01)) throw new Error(`the graphics chip answers ${got!.value}, not ${right!.value}`);
            }
            const typical = ms.slice(3).sort((a, b) => a - b)[1]!;
            if (typical > TOGETHER_MS) {
                await session.release();
                return null;
            }
            policy.many = { ort: fast as never, session: session as never, from: 4 };
            return typical;
        } catch (e) {
            console.warn("The graphics chip can’t run the trained bot.", e);
            return null;
        } finally {
            model = null;
        }
    })();
    return gpu;
}

/**
 * The net bot at `level`, its net loaded once per worker; null if it can't be (then the hand-made bot plays). `dir`: where public/bot is served.
 * Hard also plays its likeliest moves on before choosing (look-ahead.ts), and answers at once when `leave` says the player has done something else.
 */
export async function netBot(dir: string, rows: Record<string, CardRow>, level: BotLevel, leave: () => boolean): Promise<NetBot | LookAhead | null> {
    const policy = await loadPolicy(dir, rows);
    const { misses } = NET_LEVELS[level];
    if (!policy) return null;
    const plain = new NetBot(policy, policy.table, 0, undefined, 0, misses, level === "hard" ? new WinSearch(WIN_SEARCH, leave) : null);
    return level === "hard" ? new LookAhead(plain, policy, policy.table, undefined, leave) : plain;
}

function loadPolicy(dir: string, rows: Record<string, CardRow>): Promise<OnnxPolicy | null> {
    setNetCardRows(rows);
    loading ??= (async () => {
        try {
            ort.env.wasm.wasmPaths = `${dir}/ort/`;
            // One thread: more would need the page to be cross-origin isolated, and the engine shares the CPU.
            ort.env.wasm.numThreads = 1;
            const [bytes, data] = await Promise.all([fetchBytes(`${dir}/${NET_BOT}.onnx`), fetchBytes(`${dir}/${NET_BOT}.bin`)]);
            const net = loadNetData(data);
            useNetData(net);
            const session = await ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
            model = bytes;
            return new OnnxPolicy(NET_BOT, ort as never, session as never, net.table);
        } catch (e) {
            console.warn("The trained bot didn't load; the hand-made one plays.", e);
            return null;
        }
    })();
    return loading;
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return res.arrayBuffer();
}
