import * as ort from "onnxruntime-web/wasm";
import type { BotLevel } from "@ygo/shared";
import type { CardRow } from "@ygo/duel/engine";
import { loadNetData, setNetCardRows, useNetData } from "@ygo/duel/net/data";
import { LookAhead } from "@ygo/duel/net/look-ahead";
import { NetBot } from "@ygo/duel/net/netbot";
import { OnnxPolicy } from "@ygo/duel/net/policy";

/*
 * The bot, at every level: a neural net trained by self-play (the ygo-selfplay repo), run in the duel worker with
 * ONNX Runtime's WebAssembly build. Its files are the site's own (public/bot): the net (<name>.onnx),
 * its card data (<name>.bin, ygo-selfplay scripts/export-app-bot.ts), and the runtime (ort/, copied
 * there by scripts/copy-ort.mjs). They're fetched once, the first time a game against the bot starts; if any of
 * it fails (an old phone, no connection), the game goes on with the hand-made bot (bot.ts).
 */

/** The net playing: run now, the running average of its weights at update 240. 53.6% ± 0.6 against the one before it (fresh-02100) over 1,600 paired deals. */
export const NET_BOT = "now-00240";

/**
 * How each level plays the same net: hard always makes the move it rates best; the others sample at a temperature,
 * but only among moves rated at least `floor` times as likely as the best one, so they misjudge, they don't blunder.
 * Against the hand-made bot of the same level (400 paired deals each, update 160 of the same run): normal 59.4% ± 1.3, easy 58.5% ± 1.3.
 */
export const NET_LEVELS: Record<BotLevel, { temperature: number; floor: number }> = {
    easy: { temperature: 4, floor: 0.05 },
    normal: { temperature: 2, floor: 0.1 },
    hard: { temperature: 0, floor: 0 },
};

/** Whether the net plays this level (not the lab's own: the hand-made bot's `plain` and `expert`). */
export const netPlays = (level: string): level is BotLevel => level in NET_LEVELS;

let loading: Promise<OnnxPolicy | null> | null = null;

/**
 * The net bot at `level`, its net loaded once per worker; null if it can't be (then the hand-made bot plays). `dir`: where public/bot is served.
 * Hard also plays its likeliest moves on before choosing (look-ahead.ts), and answers at once when `leave` says the player has done something else.
 */
export async function netBot(dir: string, rows: Record<string, CardRow>, level: BotLevel, leave: () => boolean): Promise<NetBot | LookAhead | null> {
    const policy = await loadPolicy(dir, rows);
    const { temperature, floor } = NET_LEVELS[level];
    if (!policy) return null;
    const plain = new NetBot(policy, policy.table, temperature, undefined, floor);
    return level === "hard" ? new LookAhead(plain, policy, policy.table, undefined, leave) : plain;
}

function loadPolicy(dir: string, rows: Record<string, CardRow>): Promise<OnnxPolicy | null> {
    setNetCardRows(rows);
    loading ??= (async () => {
        try {
            ort.env.wasm.wasmPaths = `${dir}/ort/`;
            // One thread: more would need the page to be cross-origin isolated, and the engine shares the CPU.
            ort.env.wasm.numThreads = 1;
            const [model, data] = await Promise.all([fetchBytes(`${dir}/${NET_BOT}.onnx`), fetchBytes(`${dir}/${NET_BOT}.bin`)]);
            const net = loadNetData(data);
            useNetData(net);
            const session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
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
