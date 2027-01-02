import site from "../worker.js";

/** Everything goes on to the same page of the new address; a tab still open here keeps its server and its pictures. */
const moved = {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (/^\/(api|store)\//.test(url.pathname)) return site.fetch(request, env);
        // (Joined as text: a path of `//elsewhere` read as a URL would be another site's. 302: an address may change again.)
        return new Response(null, { status: 302, headers: { location: env.HOME + url.pathname + url.search, "cache-control": "no-store" } });
    },
};
export default moved;
