import { NextRequest, NextResponse } from 'next/server';
import { getAdminAuth } from '@/lib/firebaseAdmin';
import { verifyAuthToken } from '@/lib/serverAuth';
import { resolveAccount, logServerActivity } from '@/lib/serverAuthz';
import { isRecent, workspacePath } from '@/lib/accessPolicy';
import { SESSION_COOKIE, SESSION_SECONDS, sessionAccount } from '@/lib/workspaceSession';
import { checkRateLimit } from '@/lib/rateLimit';

const options = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' } as const;
const headers = { 'Cache-Control': 'private, no-store' };
const denied = () => new NextResponse('Not Found', { status: 404, headers });

function sameOrigin(req: NextRequest) {
    const origin = req.headers.get('origin');
    if (!origin || req.headers.get('x-relu-session') !== '1') return false;
    if (process.env.APP_ORIGIN) return origin === process.env.APP_ORIGIN;
    return origin === `https://${req.headers.get('host')}` ||
        (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) && origin === `http://${req.headers.get('host')}`);
}

export async function POST(req: NextRequest) {
    if (!sameOrigin(req)) return denied();
    const base = workspacePath(process.env.ADMIN_ENTRY_SEGMENT);
    const auth = await verifyAuthToken(req);
    if (!base || !auth || !isRecent(auth.authTime, 300)) return denied();
    try {
        const account = await resolveAccount(auth.uid);
        if (!account || (account.isAdmin && process.env.ADMIN_REQUIRE_MFA === 'true' && !auth.mfa)) return denied();
        const limit = await checkRateLimit(auth.uid, 'session');
        if (!limit.allowed) return new NextResponse(null, { status: 429, headers });
        const destination = base + (account.scope === 'former' ? '/ex-core/settings' : account.scope === 'onboarding' ? '/onboarding' : '');
        const cookie = await getAdminAuth().createSessionCookie(req.headers.get('authorization')!.slice(7), { expiresIn: SESSION_SECONDS * 1000 });
        const result = NextResponse.json({ destination }, { headers });
        result.cookies.set(SESSION_COOKIE, cookie, { ...options, maxAge: SESSION_SECONDS });
        await logServerActivity(account.uid, account.name, 'WORKSPACE_LOGIN');
        return result;
    } catch {
        console.error('[session] Could not issue session');
        return denied();
    }
}

export async function DELETE(req: NextRequest) {
    if (!sameOrigin(req)) return denied();
    const account = await sessionAccount(req.cookies.get(SESSION_COOKIE)?.value);
    let status = 204;
    if (account) {
        try {
            await getAdminAuth().revokeRefreshTokens(account.uid);
            await logServerActivity(account.uid, account.name, 'WORKSPACE_LOGOUT');
        } catch {
            console.error('[session] Revocation failed');
            status = 503;
        }
    }
    const result = new NextResponse(null, { status, headers });
    result.cookies.set(SESSION_COOKIE, '', { ...options, maxAge: 0 });
    return result;
}

// Resume an existing login without publishing the workspace address.
export async function GET(req: NextRequest) {
    const account = await sessionAccount(req.cookies.get(SESSION_COOKIE)?.value);
    const base = workspacePath(process.env.ADMIN_ENTRY_SEGMENT);
    // Account disclosure: never send a path, role list or identity to the menu.
    if (req.nextUrl.searchParams.get('access') === '1') {
        const identity = account && base ? await verifyAuthToken(req) : null;
        if (!account || !identity || identity.uid !== account.uid ||
            (account.isAdmin && process.env.ADMIN_REQUIRE_MFA === 'true' && !identity.mfa)) return denied();
        return NextResponse.json({ manage: account.isAdmin && account.scope === 'admin' }, { headers });
    }
    const location = !account || !base ? '/auth/login' : base + (account.scope === 'former' ? '/profile' : account.scope === 'onboarding' ? '/onboarding' : '');
    return new Response(null, {status: 303, headers: {...headers, Location: location}});
}
