// Regression tests for privileged-route authorization and security headers.
//
// These routes used to trust `admins/{uid}.role === "CTO"` directly from a raw
// token check, which kept deactivated and Ex-Core accounts privileged. They now
// resolve the caller through serverAuthz (status + Ex-Core aware).
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

import { safeHttpUrl, safePhotoUrl } from '../src/lib/publicUrl.ts';

const read = (path) => readFileSync(path, 'utf8');

test('routine access uses the active session; destructive actions still require recent authentication', async t => {
    const { registerHooks } = await import('node:module');
    const mocks = {
        './serverAuth': `export const verifyAuthToken = request => request.token`,
        './firebaseAdmin': `export const account = { role: 'CTO', status: 'active' };
            export const getAdminFirestore = () => ({ collection: () => ({ doc: () => ({
                get: async () => ({ data: () => account })
            }) }) });`,
    };
    const hooks = registerHooks({ resolve(specifier, context, next) {
        if (Object.hasOwn(mocks, specifier)) {
            return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mocks[specifier]) };
        }
        if (context.parentURL?.endsWith('/serverAuthz.ts') && specifier.startsWith('./')) {
            return next(specifier + '.ts', context);
        }
        return next(specifier, context);
    }});
    t.after(() => hooks.deregister());
    const { getAdminContext, getAdminAuthorization } = await import('../src/lib/serverAuthz.ts');
    const { account } = await import('./firebaseAdmin');
    const now = Date.now() / 1000;
    const token = { uid: 'staff', authTime: now - 3600, mfa: true };
    for (const [method, path] of [['POST', 'admin/role'], ['DELETE', 'admin/delete-admin'],
        ['PATCH', 'admin/students'], ['POST', 'admin/events/workflow'], ['DELETE', 'admin/nicknames'],
        ['POST', 'send-email'], ['POST', 'birthday-send']]) {
        const request = { method, url: `https://example.org/api/${path}`, token };
        assert.equal((await getAdminContext(request))?.isCTO, true, path);
    }
    const request = { token };
    assert.equal((await getAdminAuthorization(request, 'recent')).failure, 'recent-sign-in');
    token.authTime = now;
    assert.equal((await getAdminContext(request, 'recent'))?.isCTO, true);
    token.authTime = now - 8 * 3600 - 1;
    assert.equal(await getAdminContext(request), null);
    assert.equal(await getAdminContext({}), null);
    token.authTime = now;
    account.status = 'inactive';
    assert.equal(await getAdminContext(request), null);
});


const createAdmin = read('./src/app/api/admin/create-admin/route.ts');
const deleteAdmin = read('./src/app/api/admin/delete-admin/route.ts');
const deleteUser = read('./src/app/api/admin/delete-user/route.ts');
const sendEmail = read('./src/app/api/send-email/route.ts');
const proxy = read('./src/proxy.ts');
const nextConfig = read('./next.config.mjs');

describe('CTO-only routes resolve the caller through serverAuthz', () => {
    for (const [name, source] of [
        ['create-admin', createAdmin],
        ['role and revocation', read('./src/app/api/admin/role/route.ts')],
        ['send-email', sendEmail],
    ]) {
        test(`${name} requires an active CTO context`, () => {
            const guard = name === 'create-admin' ? "getAdminContext(request, 'recent')" : 'getAdminContext(request)';
            assert.ok(source.includes(guard), 'uses the shared authorization layer');
            assert.ok(source.includes('ctx.isCTO') || source.includes('actor.isCTO'), 'requires the CTO invariant');
            assert.ok(!source.includes("data()?.role !== 'CTO'"), 'does not trust a raw role string');
        });
    }

    test('revocation delegates to the guarded transaction and preserves student identities', () => {
        assert.match(deleteAdmin, /POST as changeAccess.*role\/route/);
        assert.match(deleteAdmin, /return changeAccess\(new Request/);
        assert.match(deleteAdmin, /action:'revoke'/);
        assert.doesNotMatch(deleteAdmin, /deleteUser\(|collection\(/);
    });
    test('delete-user allows self-deletion and requires CTO for other accounts', () => {
        assert.ok(deleteUser.includes('verifyAuthToken(request)'), 'self path still proves identity from the token');
        assert.ok(deleteUser.includes('const isSelf = targetUid === authResult.uid'), 'self-deletion is explicit');
        assert.ok(deleteUser.includes('if (!isSelf)'), 'other accounts take the privileged path');
        assert.ok(deleteUser.includes('ctx.isCTO'), 'deleting another account is CTO-only');
        assert.ok(deleteUser.includes('DELETE_OWN_ACCOUNT'), 'self-deletion is audited');
    });
});

describe('global security headers', () => {
    test('pages cannot be framed and forms stay same-origin', () => {
        assert.ok(proxy.includes("frame-ancestors 'none'"), 'CSP blocks framing');
        assert.ok(proxy.includes("form-action 'self'"), 'CSP restricts form targets');
        assert.ok(nextConfig.includes("value: 'DENY'"), 'legacy clickjacking header present');
    });

    test('responses set HSTS, nosniff, referrer and permissions policy once', () => {
        assert.ok(nextConfig.includes('Strict-Transport-Security'), 'HSTS present');
        assert.ok(nextConfig.includes('X-Content-Type-Options'), 'MIME sniffing blocked');
        assert.ok(nextConfig.includes('Referrer-Policy'), 'referrer limited');
        assert.ok(nextConfig.includes('Permissions-Policy'), 'sensitive browser APIs disabled');
        assert.ok(nextConfig.includes("value: 'DENY'"), 'framing denied');
        assert.ok(!proxy.includes('X-Frame-Options'), 'proxy does not duplicate frame headers');
    });
});

describe('photo URL boundary', () => {
    test('same-origin paths are accepted', () => {
        assert.strictEqual(safePhotoUrl('/api/images/abc12345'), '/api/images/abc12345');
        assert.strictEqual(safePhotoUrl('https://example.com/a.png'), 'https://example.com/a.png');
    });

    test('protocol-relative and traversal-ish values are rejected', () => {
        assert.strictEqual(safePhotoUrl('//evil.example/a.png'), null);
        assert.strictEqual(safePhotoUrl('/\\evil.example'), null);
        assert.strictEqual(safePhotoUrl('javascript:alert(1)'), null);
        assert.strictEqual(safePhotoUrl(''), null);
    });

    test('safeHttpUrl only permits http(s)', () => {
        assert.ok(safeHttpUrl('https://example.com'));
        assert.strictEqual(safeHttpUrl('javascript:alert(1)'), null);
        assert.strictEqual(safeHttpUrl('data:text/html,x'), null);
    });
});

describe('authentication flows allow personal and college emails for admins while preserving student college verification', () => {
    const loginPage = read('./src/app/(public)/auth/login/page.tsx');
    const signupPage = read('./src/app/(public)/auth/signup/page.tsx');
    const requestPage = read('./src/app/(public)/auth/request/page.tsx');
    const rules = read('./firestore.rules');
    const registrationsRoute = read('./src/app/api/registrations/route.ts');

    test('login and admin request pages allow personal and college emails without Workspace restrictions', () => {
        assert.ok(!loginPage.includes('Workspace sign-in failed'), 'misleading Workspace error removed');
        assert.ok(!requestPage.includes('Only @av.students.amrita.edu'), 'no college domain restriction on admin request');
        assert.ok(requestPage.includes('Pending CTO Approval'), 'pending applicants can view request status');
    });

    test('student registration and backend enforcement preserve mandatory college email verification', () => {
        assert.ok(signupPage.includes('Only @av.students.amrita.edu emails are allowed.'), 'student signup preserves college domain check');
        assert.ok(rules.includes('function studentEmail(email)'), 'Firestore rules enforce student college domain');
        assert.ok(rules.includes('!exists(/databases/$(database)/documents/admins/$(uid))'), 'admin applicants cannot create student profiles');
        assert.ok(rules.includes('!exists(/databases/$(database)/documents/users/$(uid))'), 'student accounts cannot self-create admin requests');
        assert.ok(registrationsRoute.includes("endsWith('@av.students.amrita.edu')"), 'registrations API enforces college student email');
        assert.ok(registrationsRoute.includes('if (adminSnap.exists)'), 'registrations API blocks admin/applicant accounts from student registration');
    });
});
