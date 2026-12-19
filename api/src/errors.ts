import type { FastifyReply, FastifyRequest } from 'fastify';

/** What a client is told when the server itself failed: nothing of what went wrong inside. */
export const SERVER_ERROR = { statusCode: 500, error: 'Internal Server Error', message: 'Something went wrong on the server. Please try again.' };

/**
 * The app's error handler. A fault of the server's own (anything that isn't a 4xx) is logged in
 * full and answered with a plain message: the real one can name collections, queries, files or
 * hosts, which is nobody's business outside. A 4xx (bad JSON, a body too large, a rate limit) is
 * the client's to fix, and goes out as Fastify writes it.
 */
export function errorHandler(error: unknown, request: FastifyRequest, reply: FastifyReply) {
    const claimed = (error as { statusCode?: unknown; status?: unknown } | null)?.statusCode ?? (error as { status?: unknown } | null)?.status;
    const status = typeof claimed === 'number' && claimed >= 400 && claimed < 600 ? claimed : reply.statusCode >= 400 ? reply.statusCode : 500;
    if (status < 500) {
        // An Error goes on to Fastify's own handler (it logs it and writes the usual body); the
        // rate limiter throws its answer as a plain object, which is sent as it is.
        return error instanceof Error ? reply.send(error) : reply.code(status).send(error);
    }
    request.log.error({ req: request, err: error }, error instanceof Error ? error.message : 'request failed');
    return reply.code(status).send({ ...SERVER_ERROR, statusCode: status, ...(status === 500 ? {} : { error: 'Server Error' }) });
}
