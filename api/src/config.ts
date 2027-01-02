import { z } from 'zod';

/**
 * The proxies believed in production when TRUST_PROXY is unset: the host's own network (private
 * addresses) and Cloudflare, which Render puts in front of every service. Cloudflare adds the
 * address that connected to it at the end of `X-Forwarded-For`, after whatever the client wrote
 * there itself, so the client is the last address that isn't one of these. (Trusting every hop
 * took the first address, the one a client can write: checked against the live service, each
 * forged address got a rate limit of its own.) Cloudflare's ranges: cloudflare.com/ips.
 */
export const PRODUCTION_PROXIES = [
    'loopback', 'linklocal', 'uniquelocal',
    '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18',
    '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
    '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
    '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];

/** Trusts the `hops` proxies nearest the server, whatever their addresses. */
export const hopsTrusted = (hops: number) => (_address: string, hop: number) => hop < hops;

/**
 * Server configuration, read once from the environment at startup. Secrets
 * (the Mongo URI and, later, OAuth/SMTP credentials) only ever come from here,
 * set in the host's dashboard or a gitignored `api/.env`, never from the repo.
 */
const EnvSchema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().positive().default(4000),
    MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
    MONGODB_DB: z.string().min(1).default('ygo-progression'),
    /** The built web app (`web/out`). When set, the API also serves the site, from one origin. */
    WEB_DIST: z.string().min(1).optional(),
    /** Public R2 bucket serving card art; allowed as an image source by the CSP. */
    IMAGE_HOST: z.url().optional(),
    /**
     * Extra origins allowed to make state-changing requests, comma-separated
     * (e.g. `http://localhost:3000` when the Next dev server calls the API).
     * The server's own origin is always allowed.
     */
    ALLOWED_ORIGINS: z
        .string()
        .default('')
        .transform(value => value.split(',').map(origin => origin.trim()).filter(Boolean)),
    /** Google sign-in is switched on only when both of these are set. */
    GOOGLE_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
    /** The API's public origin, used to build the Google redirect URI. Defaults to `http://localhost:<PORT>`. */
    PUBLIC_URL: z.url().optional(),
    /** Outgoing mail over SMTP (Gmail by default). Verification and reset emails need `SMTP_USER` and `SMTP_PASSWORD`. */
    SMTP_HOST: z.string().min(1).default('smtp.gmail.com'),
    SMTP_PORT: z.coerce.number().int().positive().default(465),
    SMTP_USER: z.string().min(1).optional(),
    /** A Gmail app password. Google displays it in groups of four; the spaces aren't part of it. */
    SMTP_PASSWORD: z.string().min(1).transform(value => value.replace(/\s+/g, '')).optional(),
    /** The From header, e.g. `YGO Progression Road <me@gmail.com>`. Defaults to `SMTP_USER`. */
    MAIL_FROM: z.string().min(1).optional(),
    /**
     * The fallback when this host can't reach the SMTP server (Render's free plan blocks the mail
     * ports): the same Gmail account, sent through the Gmail API over HTTPS. A refresh token with
     * the `gmail.send` scope, from `npm run gmail-token -w @ygo/api`. The OAuth client defaults
     * to Google sign-in's (`GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`).
     */
    GMAIL_REFRESH_TOKEN: z.string().min(1).optional(),
    GMAIL_CLIENT_ID: z.string().min(1).optional(),
    GMAIL_CLIENT_SECRET: z.string().min(1).optional(),
    /** Where the browser lands after Google sign-in. Defaults to PUBLIC_URL; set to the Next dev server locally. */
    WEB_URL: z.url().optional(),
    /**
     * Which proxies in front of the server are believed when they say who the client is
     * (`X-Forwarded-For`): rate limits count by that address. A number is how many proxies sit in
     * front: that many hops, counted from the server, are trusted, and the address one further out
     * is the client's (only right where nothing reaches the server except through those proxies,
     * as on Render; anyone connecting straight to it could name any address). Or a comma-separated
     * list of the proxies' addresses or ranges (`10.0.0.0/8, 127.0.0.1`); or `true`/`false` for
     * all or none. Unset: PRODUCTION_PROXIES in production, none elsewhere.
     */
    // (Unset in production: see PRODUCTION_PROXIES.)
    TRUST_PROXY: z
        .string()
        .trim()
        .optional()
        .transform((value, ctx): boolean | string[] | ((address: string, hop: number) => boolean) | undefined => {
            if (!value) return undefined;
            if (value === 'true' || value === 'false') return value === 'true';
            // (As a function: Fastify takes a bare number to mean "trust nothing". Hop 0 is whoever connected to the server.)
            if (/^\d{1,2}$/.test(value)) return hopsTrusted(Number(value));
            const ranges = value.split(',').map(range => range.trim()).filter(Boolean);
            if (ranges.length && ranges.every(range => /^[0-9a-fA-F:.]+(\/\d{1,3})?$/.test(range))) return ranges;
            ctx.addIssue({ code: 'custom', message: 'must be true, false, a number of proxies, or a comma-separated list of addresses or ranges' });
            return z.NEVER;
        }),
    /**
     * Email to one address is held back so nobody's inbox can be flooded through the sign-up,
     * "send it again" and "forgot password" forms: one message every MAIL_COOLDOWN_SECONDS, and
     * MAIL_DAILY_MAX in a day.
     */
    MAIL_COOLDOWN_SECONDS: z.coerce.number().int().min(0).default(120),
    MAIL_DAILY_MAX: z.coerce.number().int().positive().default(8),
    /** What the host lets the server send in a month, in GB (Render's free plan: 5). The admins are told at 50% and 80%. 0: not counted. */
    TRAFFIC_LIMIT_GB: z.coerce.number().min(0).default(5),
});

export type Config = z.infer<typeof EnvSchema>;

/** Parses `env`, throwing a readable error that names the bad keys (never their values). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
    const parsed = EnvSchema.safeParse(env);
    if (!parsed.success) {
        const problems = parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`);
        throw new Error(`Invalid server environment:\n  ${problems.join('\n  ')}`);
    }
    return parsed.data;
}
