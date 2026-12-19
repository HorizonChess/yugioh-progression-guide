/** The parts of a request the log line is made of (Fastify hands its own request to the serializer). */
interface LoggedRequest {
    method?: string;
    url?: string;
    headers?: Record<string, string | string[] | undefined>;
    host?: string;
    ip?: string;
    socket?: { remotePort?: number } | null;
}

/**
 * A URL as it's written to the log: its path, with the query string left out. Query strings carry
 * secrets (a guest duel's token on its socket, invite codes, the one-time links from emails), and
 * logs are kept, read and shipped around far more freely than the database.
 */
export function loggedUrl(url: string | undefined): string {
    if (!url) return '';
    const queryStart = url.indexOf('?');
    return queryStart === -1 ? url : `${url.slice(0, queryStart)}?…`;
}

/**
 * How a request is written to the log: what Fastify writes by itself, with the URL's query string
 * left out. `remoteAddress` is the client's address as the server takes it (the one rate limits
 * count by): after a change to TRUST_PROXY, it's where to check that a forged `X-Forwarded-For`
 * isn't believed.
 */
export function logRequest(request: LoggedRequest) {
    const version = request.headers?.['accept-version'];
    return {
        method: request.method,
        url: loggedUrl(request.url),
        version: typeof version === 'string' ? version : undefined,
        host: request.host,
        remoteAddress: request.ip,
        remotePort: request.socket?.remotePort,
    };
}
