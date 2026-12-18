import { getAdminAuth } from './firebaseAdmin';

// Revocation/disabled checks require Firebase Auth, not just JWT signature checks.
export async function verifyAuthToken(request: Request) {
    const header = request.headers.get('authorization');
    if (!header || header.length > 8192 || !/^Bearer [^\s]+$/.test(header)) return null;
    try {
        const token = await getAdminAuth().verifyIdToken(header.slice(7), true);
        return { uid: token.uid, email: token.email, verified: token.email_verified === true,
            authTime: token.auth_time, mfa: Boolean(token.firebase?.sign_in_second_factor) };
    } catch {
        return null;
    }
}
