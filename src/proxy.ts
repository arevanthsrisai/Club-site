import { NextRequest, NextResponse } from "next/server";

// Sets the Content-Security-Policy with a fresh nonce per request. Next.js reads the nonce
// from the request header and adds it to its own scripts, so no 'unsafe-inline' is needed
// for scripts. 'strict-dynamic' lets those scripts load Firebase's Google scripts.
import { preview, previewAllows } from './lib/preview';
import { workspacePath, canOpen } from './lib/accessPolicy';
import { isAllowedRequestOrigin } from './lib/origin';
import { canShareDelivery, DELIVERY_VARY, privateHeaders, PRIVATE_NO_STORE } from './lib/cachePolicy';

const hidden = () => new NextResponse('Not Found', { status: 404, headers: {
    ...privateHeaders, 'X-Robots-Tag': 'noindex, nofollow',
} });

export async function proxy(request: NextRequest) {
    const path = request.nextUrl.pathname;
    const readable = request.method === 'GET' || request.method === 'HEAD';
    const icon = path === '/icon.png' || path === '/apple-icon.png';
    // Keep bundled files outside the page/CSP and preview flows, as before.
    if (path.startsWith('/images/') || path.startsWith('/avatars/')) {
        return readable ? NextResponse.next() : new NextResponse(null, {
            status: 405, headers: { ...privateHeaders, Allow: 'GET, HEAD' },
        });
    }
    const origin = request.headers.get('origin');
    if (preview) {
        if (request.headers.get('host') !== 'localhost:3425') return hidden();
        if (!previewAllows(path, request.method)) {
            return NextResponse.json({ error: 'Read-only preview. Use the emulator for changes.' },
                { status: 403, headers: privateHeaders });
        }
    }
    // These fixed metadata handlers contain no page scripts, nonce, or viewer data.
    if (readable && (path === '/robots.txt' || path === '/sitemap.xml') &&
        ['rsc', 'next-router-state-tree', 'next-router-prefetch', 'next-router-segment-prefetch'].every(h => !request.headers.has(h))) {
        const response = NextResponse.next();
        response.headers.set('Vary', DELIVERY_VARY);
        response.headers.set('Cache-Control', canShareDelivery(request) && !request.nextUrl.search
            ? 'public, max-age=300, s-maxage=3600' : PRIVATE_NO_STORE);
        return response;
    }
    if (path === '/api' || path.startsWith('/api/')) {
        if (!readable) {
            if (origin && !isAllowedRequestOrigin(origin, request.headers.get('host'), request.headers.get('x-forwarded-host'))) {
                return new NextResponse(null, { status: 403, headers: privateHeaders });
            }
            if (request.headers.get('sec-fetch-site') === 'cross-site') return new NextResponse(null, { status: 403, headers: privateHeaders });
            const size = Number(request.headers.get('content-length') || 0);
            if (!request.headers.get('content-type')?.startsWith('multipart/form-data') && size > 1048576) {
                return new NextResponse(null, { status: 413, headers: privateHeaders });
            }
        }
        const api = NextResponse.next();
        if (!readable || !/^\/api\/(images\/[A-Za-z0-9_-]{8,64}|gallery\/media|avatars)$/.test(path)) {
            api.headers.set('Cache-Control', PRIVATE_NO_STORE);
        }
        return api;
    }
    if (/^\/admin(?:\/|$)/i.test(path)) return hidden();
    const base = workspacePath(process.env.ADMIN_ENTRY_SEGMENT);
    const internal = base && (path === base || path.startsWith(base + '/')) ? path.slice(base.length) || '/' : null;
    if (internal) {
        const { sessionAccount, SESSION_COOKIE } = await import('./lib/workspaceSession');
        const account = await sessionAccount(request.cookies.get(SESSION_COOKIE)?.value);
        if (!account || !canOpen(account, internal)) return hidden();
    }
    const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
    const isDev = process.env.NODE_ENV === "development";

    const csp = [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://apis.google.com https://www.googletagmanager.com${isDev ? " 'unsafe-eval'" : ""}`,
        // React style attributes need 'unsafe-inline'; a nonce here would switch it off.
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        "worker-src 'self' blob:",
        "media-src 'self' blob:",
        "img-src 'self' data: blob: https://reluclub.cloud.run https://relu-website-service-asia-735268143198.asia-south1.run.app https://relu-website-service-asia-7izwcfkkqq-el.a.run.app https://firebasestorage.googleapis.com https://lh3.googleusercontent.com https://images.unsplash.com https://www.google-analytics.com https://www.googletagmanager.com",
        preview ? [
            "connect-src 'self' ws://localhost:3425",
            'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword',
            'https://identitytoolkit.googleapis.com/v1/accounts:lookup',
            'https://identitytoolkit.googleapis.com/v1/recaptchaParams',
            'https://identitytoolkit.googleapis.com/v2/recaptchaConfig',
            'https://identitytoolkit.googleapis.com/v2/accounts/mfaSignIn:finalize',
            'https://securetoken.googleapis.com/v1/token',
            'https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel',
            `https://firestore.googleapis.com/v1/projects/${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}/databases/${process.env.NEXT_PUBLIC_FIRESTORE_DATABASE_ID}/documents:runAggregationQuery`,
        ].join(' ') : `connect-src 'self' ${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === 'demo-relu' ? 'http://127.0.0.1:8197 http://127.0.0.1:9197' : ''} https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://*.firebase.com https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com`,
        process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ? `frame-src https://${process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN}` : "frame-src 'none'",
        // Our pages may never be framed (clickjacking) and forms may only post
        // back to this origin.
        "frame-ancestors 'none'",
        "form-action 'self'",
        "object-src 'none'",
        "base-uri 'self'",
    ].join("; ");

    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-nonce", nonce);
    requestHeaders.set("Content-Security-Policy", csp);

    requestHeaders.delete('x-workspace-page');
    const target = request.nextUrl.clone();
    if (internal) {
        target.pathname = '/admin' + (internal === '/' ? '' : internal);
        requestHeaders.set('x-workspace-page', internal);
    }
    const init = { request: { headers: requestHeaders } };
    const response = internal ? NextResponse.rewrite(target, init) : NextResponse.next(init);
    // Next normalizes numeric loopback to localhost. The preview's listener is
    // 127.0.0.1 even though its browser origin is localhost. Match the listener
    // so Next does not issue a second public request to the blocked legacy path.
    if (internal && target.hostname === 'localhost' && (
        request.headers.get('host') === `127.0.0.1:${target.port}` ||
        (preview && target.port === '3425' && request.headers.get('host') === 'localhost:3425')
    )) {
        response.headers.set('x-middleware-rewrite', target.href.replace('://localhost:', '://127.0.0.1:'));
    }
    if (!icon || !readable) response.headers.set('Cache-Control', PRIVATE_NO_STORE);
    if (internal || /^\/(?:auth|profile)(?:\/|$)/.test(path)) {
        response.headers.set('X-Robots-Tag', 'noindex, nofollow');
        response.headers.set('Referrer-Policy', 'no-referrer');
    }
    // The remaining hardening headers (HSTS, nosniff, referrer, permissions,
    // frame options) are set once in next.config.mjs for every route; adding
    // them here too would emit conflicting duplicates.
    response.headers.set("Content-Security-Policy", csp);
    return response;
}

export const config = {
    matcher: ['/((?!_next/static(?:/|$)|_next/image(?:/|$)).*)'],
};
