/**
 * The site on Cloudflare: its files are served as static assets (free, and without this Worker). Here come
 * only /api, live sockets included, to be passed on to the server at API_ORIGIN (to the browser it's all one
 * origin, so the session cookie stays same-site), and /store: the card pictures and the duel engine's data,
 * from the R2 bucket.
 */

/**
 * A file of the bucket. Browsers keep it, so each asks for it once: a request here counts towards the free
 * plan's 100,000 a day. The engine's data lies under its version's name, so it never changes; a card's picture hardly does.
 */
async function stored(request, env, key) {
    if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
    const engine = key.startsWith("engine/");
    const file = key && (request.method === "HEAD" ? await env.STORE.head(key) : await env.STORE.get(key, { onlyIf: request.headers }));
    // (A card without a script is asked for in every duel it's in.)
    if (!file) return new Response(null, { status: 404, headers: { "cache-control": engine ? "public, max-age=3600" : "no-store" } });
    const headers = new Headers();
    file.writeHttpMetadata(headers);
    for (const [name, value] of Object.entries({
        "cache-control": engine ? "public, max-age=31536000, immutable" : "public, max-age=7776000",
        "cross-origin-resource-policy": "same-origin",
        "x-content-type-options": "nosniff",
        etag: file.httpEtag,
    })) headers.set(name, value);
    if (request.method === "HEAD") return new Response(null, { headers });
    // (No body: the browser's own copy is still the same.)
    // ("manual": the engine's data is stored gzipped and goes out as it is, not gzipped a second time.)
    return "body" in file && file.body ? new Response(file.body, { headers, ...(headers.has("content-encoding") ? { encodeBody: "manual" } : {}) }) : new Response(null, { status: 304, headers });
}

const worker = {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (url.pathname.startsWith("/store/")) return stored(request, env, decodeURIComponent(url.pathname.slice("/store/".length)));
        if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

        const target = new URL(url.pathname + url.search, env.API_ORIGIN);
        const passed = new Request(target, request);
        // The server lets in its own origin only (api/src/middleware/originCheck.ts). This site's is as good
        // as its own; any other site's goes on as it came, to be turned away.
        if (request.headers.get("origin") === url.origin) passed.headers.set("origin", target.origin);
        // Who is asking, for the server's rate limits: what the client wrote here itself is dropped.
        const client = request.headers.get("cf-connecting-ip");
        if (client) passed.headers.set("x-forwarded-for", client);
        else passed.headers.delete("x-forwarded-for");
        // (A redirect is the browser's to follow: signing in with Google goes through a few.)
        return fetch(passed, { redirect: "manual" });
    },
};
export default worker;
