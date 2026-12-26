// Run against a built local standalone server with bundled assets copied in.
// No real cookies, B2 credentials, or production mutations are needed.
import assert from 'node:assert/strict';

const origin = process.env.CDN_SMOKE_ORIGIN || 'http://127.0.0.1:3491';
const workspace = '/cache-smoke-workspace'; // Set ADMIN_ENTRY_SEGMENT to this synthetic segment locally.
assert.match(origin, /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/);
const run = (path, options) => fetch(origin + path, { redirect: 'manual', signal: AbortSignal.timeout(15_000), ...options });
const policy = res => res.headers.get('cache-control') || '';
const privateResponse = res => {
    assert.match(policy(res), /\bprivate\b/, res.url);
    assert.match(policy(res), /\bno-store\b/, res.url);
    assert.doesNotMatch(policy(res), /\bpublic\b/, res.url);
};
const head = (path, headers) => run(path, { method: 'HEAD', headers });

const home = await run('/');
assert.equal(home.status, 200);
privateResponse(home);
const html = await home.text();
const nonce = home.headers.get('content-security-policy')?.match(/'nonce-([^']+)'/)?.[1];
assert.ok(nonce && html.includes(`nonce="${nonce}"`), 'CSP nonce must match the page');
assert.ok(!(await head('/')).headers.get('content-security-policy').includes(nonce), 'nonce is fresh');
const asset = html.match(/(?:href|src)="(\/_next\/static\/[^"?]+)/)?.[1];
assert.ok(asset);
const immutable = await head(asset);
assert.equal(immutable.status, 200);
assert.equal(policy(immutable), 'public, max-age=31536000, immutable');

const staticPolicy = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800';
for (const path of ['/images/banner.png', '/avatars/aesthetic/aesthetic_01.jpeg', '/icon.png', '/apple-icon.png']) {
    const res = await head(path);
    assert.equal(res.status, 200, path);
    assert.equal(policy(res), staticPolicy, path);
}
const missing = await head('/images/cdn-smoke-missing.png');
assert.equal(missing.status, 404);
privateResponse(missing);
const partial = await head('/images/banner.png', { Range: 'bytes=0-2' });
assert.equal(partial.status, 206);
privateResponse(partial);

const avatars = await head('/api/avatars');
assert.equal(avatars.status, 200);
assert.equal(policy(avatars), 'public, max-age=3600, s-maxage=86400');
assert.match(avatars.headers.get('vary'), /Cookie, Authorization, Range/i);
for (const headers of [{ Cookie: '__session=synthetic' }, { Authorization: 'Bearer synthetic' }]) {
    privateResponse(await head('/api/avatars', headers));
}
for (const [path, status] of [['/api/health', 200], ['/api/gallery/media?key=invalid', 400],
    ['/api/images/invalid', 400], ['/admin', 404], [workspace, 404], [`${workspace}/gallery`, 404],
    ['/profile', 200], ['/auth/login', 200]]) {
    const res = await head(path);
    assert.equal(res.status, status, path);
    privateResponse(res);
}
privateResponse(await head('/profile', { RSC: '1' }));

const rejection = await run('/api/session', { method: 'POST', headers: { Origin: 'https://example.invalid' } });
assert.equal(rejection.status, 403);
privateResponse(rejection);
const login = await run('/api/session', { method: 'POST', headers: { Origin: origin, 'X-ReLU-Session': '1' } });
assert.equal(login.status, 404);
assert.equal(login.headers.has('set-cookie'), false);
privateResponse(login);
const logout = await run('/api/session', { method: 'DELETE', headers: { Origin: origin, 'X-ReLU-Session': '1' } });
assert.equal(logout.status, 204);
privateResponse(logout);
const cookie = logout.headers.get('set-cookie');
for (const attribute of [/^__session=;/, /Max-Age=0/i, /Path=\//i, /Secure/i, /HttpOnly/i, /SameSite=Strict/i]) {
    assert.match(cookie, attribute);
}

const optimizer = src => `/_next/image?url=${encodeURIComponent(src)}&w=640&q=75`;
for (const format of ['image/avif', 'image/webp']) {
    const res = await head(optimizer('/images/banner.png'), { Accept: format });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), format);
    assert.match(res.headers.get('vary'), /\bAccept\b/i);
}
for (const source of ['/api/gallery/media?key=profiles%2Fprivate.jpg', '/api/images/asset-123',
    '/images/cdn-smoke-missing.png', 'https://lh3.googleusercontent.com/example']) {
    const res = await head(optimizer(source), { Accept: 'image/webp' });
    assert.equal(res.status, 400, source);
    privateResponse(res);
}
console.log('PASS: built-origin CDN smoke (static/errors/range, optimizer formats and input rejection, CSP, RSC/private routes, session/logout, hidden admin).');
