import * as ort from "onnxruntime-web/wasm";
import type { CardRow } from "@ygo/duel/engine";
import { loadNetData, setNetCardRows, useNetData } from "@ygo/duel/net/data";
import { NetBot } from "@ygo/duel/net/netbot";
import { OnnxPolicy } from "@ygo/duel/net/policy";

/*
 * The hard bot: a neural net trained by self-play (the ygo-selfplay repo), run in the duel worker with
 * ONNX Runtime's WebAssembly build. Its files are the site's own (public/bot): the net (<name>.onnx),
 * its card data (<name>.bin, ygo-selfplay scripts/export-app-bot.ts), and the runtime (ort/, copied
 * there by scripts/copy-ort.mjs). They're fetched once, the first time a hard game starts; if any of it
 * fails (an old phone, no connection), the game goes on with the hand-made hard bot (bot.ts).
 */

/** The snapshot playing as hard: run fresh, version 2100 (λ 0.92), 1110 Elo to the hand-made hard bot's 1068. */
export const NET_BOT = "fresh-02100";

let loading: Promise<NetBot | null> | null = null;

/** The net bot, loaded once per worker; null if it can't be (then the hand-made hard bot plays). `dir`: where public/bot is served. */
export function netBot(dir: string, rows: Record<string, CardRow>): Promise<NetBot | null> {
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
            return new NetBot(new OnnxPolicy(NET_BOT, ort as never, session as never, net.table), net.table, 0);
        } catch (e) {
            console.warn("The trained hard bot didn't load; the hand-made one plays.", e);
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
