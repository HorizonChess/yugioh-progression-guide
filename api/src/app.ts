import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import type { ObjectId } from 'mongodb';
import { createEmailFlows } from './auth/email-flows';
import { AUTH_PAGE_PATH } from './auth/landing';
import { ensureGoogleIndexes } from './auth/google/pending';
import { ensureSessionIndexes } from './auth/sessions';
import { ensureThrottleIndexes } from './auth/throttles';
import { ensureTokenIndexes } from './auth/tokens';
import { ensureUserIndexes } from './auth/users';
import { registerBackground } from './background';
import { createCardCatalog, type CardCatalog } from './cards/catalog';
import { PRODUCTION_PROXIES, type Config } from './config';
import { connectDb } from './db';
import { errorHandler } from './errors';
import { logRequest } from './logging';
import { createDuelHub, ensureDuelIndexes, type DuelHub } from './duel/hub';
import { createRivalMinder, type RivalMinder } from './game/rival';
import { ensureBugReportIndexes } from './game/bug-reports';
import { ensureInviteIndexes } from './game/invites';
import { ensureMatchIndexes } from './game/matches';
import { createNotifier, ensureNotificationIndexes, type NotificationPayload, type NotificationType, type Notifier } from './game/notifications';
import { ensurePackIndexes } from './game/packs';
import { ensureSeriesIndexes } from './game/series';
import { migrateCardIds } from './cards/card-ids-migration';
import { createMailer, type Mailer } from './mail/mailer';
import { watchTraffic } from './traffic';
import { cors } from './middleware/cors';
import { originCheck } from './middleware/originCheck';
import { accountRoutes } from './routes/account';
import { authRoutes } from './routes/auth';
import { deckRoutes } from './routes/decks';
import { duelRoutes } from './routes/duels';
import { googleRoutes } from './routes/google';
import { healthRoutes } from './routes/health';
import { bugReportRoutes } from './routes/bug-reports';
import { cardRoutes } from './routes/cards';
import { inviteRoutes } from './routes/invites';
import { profileRoutes } from './routes/profile';
import { matchRoutes } from './routes/matches';
import { notificationRoutes } from './routes/notifications';
import { pushRoutes } from './routes/push';
import { createPusher, pushSender, type Pusher, type PushDelivery } from './game/push';
import { packRoutes } from './routes/packs';
import { seriesRoutes } from './routes/series';
import { nextSegmentRewrite } from './static-site';

/** Origins the web app loads from besides its own: card data, pack art, card art. */
const YGOPRODECK_API = 'https://db.ygoprodeck.com';
/** Yugipedia serves pack art from img.; old ms. links redirect there. */
const PACK_ART_HOSTS = ['https://img.yugipedia.com', 'https://ms.yugipedia.com'];

/**
 * Next's build files carry a content hash, so they never change; images and fonts
 * rarely do. Pages and their prefetch payloads always revalidate, so a deploy shows up.
 */
export function cacheControlFor(filePath: string): string {
    const p = filePath.replaceAll('\\', '/');
    if (p.includes('/_next/static/')) return 'public, max-age=31536000, immutable';
    if (/\.(html|txt)$/.test(p)) return 'no-cache';
    return 'public, max-age=604800';
}

export interface AppOptions {
    config: Config;
    /** Defaults to on, except under test. */
    logger?: boolean;
    /** The `fetch` used to reach Google's token endpoint. Tests substitute a fake. */
    googleFetch?: typeof fetch;
    /** Delivers verification and reset emails. Defaults to SMTP from the config. */
    mailer?: Mailer;
    /** Hands push notifications to the devices' push services. Defaults to web push; tests substitute a fake. */
    pushDelivery?: PushDelivery;
}

declare module 'fastify' {
    interface FastifyInstance {
        /** The synced card data, read and cached for game rules. */
        catalog: CardCatalog;
        notifier: Notifier;
        /** Push notifications to players' devices. */
        pusher: Pusher;
        /** Duels on the rules engine: storage, live sessions and their sockets. */
        duels: DuelHub;
        /** The bot rivals of solo runs: their packs, prizes and decks. */
        rivals: RivalMinder;
        /** Stores a notification and pushes it live, without holding up the response. */
        notify(userId: ObjectId, type: NotificationType, seriesId: ObjectId, payload: NotificationPayload): void;
    }
}

/**
 * Builds the server: security headers, rate limiting, the database, the `/api`
 * routes and (when `WEB_DIST` is set) the static site, all from one origin so
 * session cookies can stay same-site.
 */
export async function buildApp({ config, logger, googleFetch, mailer, pushDelivery }: AppOptions): Promise<FastifyInstance> {
    const rewriteSegment = config.WEB_DIST ? nextSegmentRewrite(config.WEB_DIST) : null;
    const app = Fastify({
        // Requests are logged without their query strings (see logRequest).
        logger: (logger ?? config.NODE_ENV !== 'test') ? { serializers: { req: logRequest } } : false,
        // Render terminates TLS at its proxy; trust it so rate limits see client IPs. Which proxies
        // exactly is TRUST_PROXY's to say; unset, the host's network and Cloudflare in production.
        trustProxy: config.TRUST_PROXY ?? (config.NODE_ENV === 'production' ? PRODUCTION_PROXIES : false),
        rewriteUrl: (req) => {
            const url = req.url ?? '/';
            return rewriteSegment ? rewriteSegment(url) : url;
        },
    });
    // Before any route: a route keeps the error handler that was set when it was added.
    app.setErrorHandler(errorHandler);

    await app.register(helmet, {
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                // Next's static export inlines its bootstrap scripts and can't nonce them.
                // A practice game runs the duel engine in the browser: WebAssembly ('wasm-unsafe-eval'),
                // in a worker the bundler starts from a blob: URL, with its data fetched from IMAGE_HOST.
                scriptSrc: ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'"],
                workerSrc: ["'self'", 'blob:'],
                styleSrc: ["'self'", "'unsafe-inline'"],
                imgSrc: ["'self'", 'data:', 'blob:', ...PACK_ART_HOSTS, ...(config.IMAGE_HOST ? [config.IMAGE_HOST] : [])],
                connectSrc: ["'self'", YGOPRODECK_API, ...(config.IMAGE_HOST ? [config.IMAGE_HOST] : [])],
                fontSrc: ["'self'", 'data:'],
                objectSrc: ["'none'"],
                baseUri: ["'self'"],
                formAction: ["'self'"],
                frameAncestors: ["'none'"],
            },
        },
    });

    await connectDb(app, config);
    await ensureUserIndexes(app.db);
    await ensureSessionIndexes(app.db);
    await ensureGoogleIndexes(app.db);
    await ensureTokenIndexes(app.db);
    await ensureThrottleIndexes(app.db);
    await ensureSeriesIndexes(app.db);
    await ensurePackIndexes(app.db);
    await ensureNotificationIndexes(app.db);
    await ensureInviteIndexes(app.db);
    await ensureMatchIndexes(app.db);
    await ensureDuelIndexes(app.db);
    await ensureBugReportIndexes(app.db);
    // One id per card (shared/src/card-ids.ts): move anything stored under another id onto it.
    const moved = await migrateCardIds(app.db);
    if (!moved.skipped) app.log.info({ moved }, 'card ids migrated');
    app.decorate('catalog', createCardCatalog(app.db));
    registerBackground(app);
    app.decorate('pusher', await createPusher(app.db, pushSender(config.PUBLIC_URL), pushDelivery));
    app.decorate('notifier', createNotifier(app.db, app.pusher));
    app.decorate('notify', (userId: ObjectId, type: NotificationType, seriesId: ObjectId, payload: NotificationPayload) =>
        app.runInBackground(() => app.notifier.send(userId, type, seriesId, payload)),
    );
    await app.register(websocket, { options: { maxPayload: 1024 } });
    app.decorate('duels', createDuelHub(app, { engineHost: config.IMAGE_HOST }));
    app.decorate('rivals', createRivalMinder(app));

    const publicUrl = config.PUBLIC_URL ?? `http://localhost:${config.PORT}`;
    const post = mailer ?? createMailer(config, app.log);
    if (config.NODE_ENV === 'production' && config.TRAFFIC_LIMIT_GB) await watchTraffic(app, post, config.TRAFFIC_LIMIT_GB);
    const emailFlows = createEmailFlows(app, post, config.WEB_URL ?? publicUrl, { cooldownMs: config.MAIL_COOLDOWN_SECONDS * 1000, perDay: config.MAIL_DAILY_MAX });

    // Rate limits cover the API only: a single page load fetches dozens of static chunks.
    await app.register(async (api) => {
        await api.register(cookie);
        api.decorateRequest('user', null);
        api.decorateRequest('series', null);
        api.addHook('onRequest', cors(config.ALLOWED_ORIGINS));
        api.addHook('onRequest', originCheck(config.ALLOWED_ORIGINS));
        // Scoped hooks only run for routes that exist; this gives CORS preflights one to hit.
        api.options('/*', async (_request, reply) => reply.code(204).send());
        await api.register(rateLimit, { max: 300, timeWindow: '1 minute' });
        await api.register(healthRoutes);
        await api.register(cardRoutes);
        const secureCookies = config.NODE_ENV === 'production';
        await api.register(authRoutes, { prefix: '/auth', secureCookies, emailFlows });
        await api.register(seriesRoutes, { prefix: '/series', catalog: app.catalog });
        await api.register(packRoutes, { prefix: '/series/:seriesId/packs' });
        await api.register(matchRoutes, { prefix: '/series/:seriesId' });
        await api.register(deckRoutes, { prefix: '/series/:seriesId' });
        await api.register(duelRoutes);
        await api.register(notificationRoutes, { prefix: '/notifications' });
        await api.register(pushRoutes, { prefix: '/push' });
        await api.register(inviteRoutes, { prefix: '/invites' });
        await api.register(profileRoutes);
        await api.register(bugReportRoutes, { prefix: '/bug-reports' });
        await api.register(accountRoutes, { prefix: '/account', secureCookies });
        if (config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET) {
            await api.register(googleRoutes, {
                prefix: '/auth/google',
                client: {
                    clientId: config.GOOGLE_CLIENT_ID,
                    clientSecret: config.GOOGLE_CLIENT_SECRET,
                    redirectUri: new URL('/api/auth/google/callback', publicUrl).toString(),
                },
                landingUrl: new URL(AUTH_PAGE_PATH, config.WEB_URL ?? publicUrl).toString(),
                secureCookies,
                ...(googleFetch ? { fetchImpl: googleFetch } : {}),
            });
        }
    }, { prefix: '/api' });

    if (config.WEB_DIST) {
        // The site's home is PUBLIC_URL (Cloudflare serves it there, and passes only /api on to this
        // server): a page opened at any other address, like this server's own, goes on to it. Only pages:
        // a tab still open here can go on fetching the files it was built with.
        const home = config.PUBLIC_URL ? new URL(config.PUBLIC_URL) : null;
        app.addHook('onRequest', async (request, reply) => {
            if (!home || request.host === home.host || request.url.startsWith('/api/')) return;
            const [pathname = '/'] = request.url.split('?');
            if (!/^(GET|HEAD)$/.test(request.method) || /\.[^/]*$/.test(pathname)) return;
            // (Joined as text: a path of `//elsewhere` read as a URL would be another site's.)
            return reply.header('cache-control', 'no-store').redirect(home.origin + request.url, 302);
        });
        await app.register(fastifyStatic, {
            root: path.resolve(config.WEB_DIST),
            // The export uses trailing slashes (`/menu/` → `menu/index.html`); redirect `/menu` there.
            redirect: true,
            // Next prefetches pages with `Range: bytes=0-63`; behind Render's Cloudflare
            // the 206 gets compressed and Chrome caches it as the whole page (blank screen).
            acceptRanges: false,
            cacheControl: false,
            setHeaders: (reply, filePath) => {
                void reply.header('cache-control', cacheControlFor(filePath));
            },
        });
    }

    app.setNotFoundHandler((request, reply) => {
        if (request.url.startsWith('/api/') || !config.WEB_DIST) {
            return reply.code(404).send({ error: 'Not Found' });
        }
        return reply.code(404).sendFile('404.html');
    });

    return app;
}
