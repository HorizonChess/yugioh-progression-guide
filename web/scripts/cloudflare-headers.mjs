/**
 * The security headers the server puts on the site's pages (api/src/app.ts, through Helmet), for when
 * Cloudflare serves them instead. api/test/cloudflare-headers.test.ts keeps the two the same.
 */
export const securityHeaders = (imageHost) => ({
    "content-security-policy": [
        "default-src 'self'", "base-uri 'self'", "font-src 'self' data:", "form-action 'self'", "frame-ancestors 'none'",
        `img-src 'self' data: blob: https://img.yugipedia.com https://ms.yugipedia.com ${imageHost}`,
        "object-src 'none'", "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'", "script-src-attr 'none'", "style-src 'self' 'unsafe-inline'",
        "upgrade-insecure-requests", "worker-src 'self' blob:", `connect-src 'self' https://db.ygoprodeck.com ${imageHost}`,
    ].join(";"),
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
    "origin-agent-cluster": "?1",
    "referrer-policy": "no-referrer",
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    "x-content-type-options": "nosniff",
    "x-dns-prefetch-control": "off",
    "x-download-options": "noopen",
    "x-frame-options": "SAMEORIGIN",
    "x-permitted-cross-domain-policies": "none",
    "x-xss-protection": "0",
});
