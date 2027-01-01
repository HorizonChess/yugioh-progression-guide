/**
 * The site on Cloudflare: its files are served as static assets (free, and without this Worker), and
 * only /api, live sockets included, comes here, to be passed on to the server at API_ORIGIN. To the
 * browser it's all one origin, so the session cookie stays same-site.
 */
const worker = {
    async fetch(request, env) {
        const url = new URL(request.url);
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
