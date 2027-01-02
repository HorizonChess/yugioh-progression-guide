import type { FastifyInstance } from 'fastify';

declare module 'fastify' {
    interface FastifyInstance {
        /** Runs `task` after the response is on its way. Failures are logged, never thrown. */
        runInBackground(task: () => Promise<void>): void;
        /** Resolves once every background task has finished. */
        settleBackground(): Promise<void>;
        /** Resolves once no one has been waiting for an answer for a moment, or after `most` ms: for long work that can step aside. */
        quiet(most: number): Promise<void>;
    }
}

/** A page asks for one thing after another: this long after the last answer, it has what it needs. */
const CALM_MS = 600;

/**
 * Work that must not delay a response, mainly outgoing email. Sending in the
 * background keeps "forgot password" the same speed whether or not the account
 * exists. Closing the app waits for anything still running.
 */
export function registerBackground(app: FastifyInstance): void {
    const pending = new Set<Promise<void>>();

    app.decorate('runInBackground', (task: () => Promise<void>) => {
        const promise: Promise<void> = task()
            .catch((err: unknown) => app.log.error({ err }, 'background task failed'))
            .finally(() => pending.delete(promise));
        pending.add(promise);
    });

    app.decorate('settleBackground', async () => {
        while (pending.size > 0) await Promise.allSettled([...pending]);
    });

    // (A socket stays open and the host's health checks never stop: neither is someone waiting.)
    const waiting = new Set<string>();
    let last = -Infinity;
    app.addHook('onRequest', async (request) => {
        if (!request.headers.upgrade && !request.url.startsWith('/api/health')) waiting.add(request.id);
    });
    app.addHook('onResponse', async (request) => {
        if (waiting.delete(request.id)) last = performance.now();
    });
    app.decorate('quiet', async (most: number) => {
        const end = performance.now() + most;
        do await new Promise((done) => setTimeout(done, waiting.size || performance.now() - last < CALM_MS ? 50 : 0));
        while (performance.now() < end && (waiting.size || performance.now() - last < CALM_MS));
    });

    app.addHook('onClose', () => app.settleBackground());
}
