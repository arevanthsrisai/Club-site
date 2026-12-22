import { getAdminAuth } from './firebaseAdmin';
import { resolveAccount } from './serverAuthz';
import { isRecent, SESSION_SECONDS } from './accessPolicy';

export const SESSION_COOKIE = process.env.NEXT_PUBLIC_RELU_PREVIEW === 'readonly'
    ? '__Host-relu-preview' : '__Host-relu-session';
export { SESSION_SECONDS };

export async function sessionAccount(cookie?: string) {
    if (!cookie || cookie.length > 8192) return null;
    try {
        const token = await getAdminAuth().verifySessionCookie(cookie, true);
        if (!isRecent(token.auth_time, SESSION_SECONDS)) return null;
        const account = await resolveAccount(token.uid);
        if (account?.isAdmin && process.env.ADMIN_REQUIRE_MFA === 'true' && !token.firebase?.sign_in_second_factor) return null;
        return account;
    } catch {
        return null;
    }
}
