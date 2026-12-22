import { verifyAuthToken } from "./serverAuth";
import { getAdminFirestore } from "./firebaseAdmin";
import { resolveRolePermissions } from "./permissions";
import { accountScope, isRecent } from "./accessPolicy";

export interface ServerAuthContext {
    uid: string;
    email?: string;
    name: string;
    role: string;
    isCTO: boolean;
    isAdmin: boolean;
    /**
     * Ex-Core hand-off account: no admin authority at all. The only server
     * routes it may use are its own profile self-service endpoints.
     */
    isExCore: boolean;
    scope?: ReturnType<typeof accountScope>;
    permissions: string[];
}

/** Resolve fresh state on each request. A former member or pending account
 * may use only explicitly scoped self-service handlers, never an admin flag. */
export async function resolveAccount(uid: string) {
    const db = getAdminFirestore();
    const data = (await db.collection("admins").doc(uid).get()).data();
    const scope = accountScope(data);
    if (!scope || !data) return null;
    const role: string = data.role;
    const isAdmin = scope === "admin";
    const isCTO = isAdmin && role === "CTO";
    let permissions: string[] = [];
    if (isAdmin) {
        const record = isCTO ? null : await db.collection("club_roles").doc(role).get();
        if (!isCTO && !record?.exists) return null;
        permissions = resolveRolePermissions({ id: role, permissions: record?.get('permissions') });
    }
    return { uid, email: data.email, name: data.displayName || "Member", role, scope,
        isCTO, isAdmin, isExCore: scope === "former", permissions };
}

type AdminAuthorization = { context: ServerAuthContext; failure?: never } | { context: null; failure: 'sign-in' | 'recent-sign-in' | 'unavailable' };

export async function getAdminAuthorization(request: Request): Promise<AdminAuthorization> {
    try {
        const auth = await verifyAuthToken(request);
        if (!auth || !isRecent(auth.authTime, 8 * 3600)) return { context: null, failure: 'sign-in' };
        const ctx = await resolveAccount(auth.uid);
        if (!ctx) return { context: null, failure: 'sign-in' };
        if (ctx.isAdmin && process.env.ADMIN_REQUIRE_MFA === 'true' && !auth.mfa) return { context: null, failure: 'sign-in' };
        const path = new URL(request.url).pathname;
        const sensitive = request.method === 'DELETE' || /\/(create-admin|role|roles\/save|delete-b2|delete-avatar|events\/workflow|forms\/delete|send-email|birthday-send|students)\/?$/.test(path);
        if (sensitive && request.method !== 'GET' && !isRecent(auth.authTime)) return { context: null, failure: 'recent-sign-in' };
        return { context: ctx };
    } catch {
        console.error('[auth] Unable to resolve account');
        return { context: null, failure: 'unavailable' };
    }
}

export async function getAdminContext(request: Request): Promise<ServerAuthContext | null> {
    return (await getAdminAuthorization(request)).context;
}

export function authorizationError(failure: NonNullable<AdminAuthorization['failure']>) {
    if (failure === 'recent-sign-in') return Response.json({ code: 'RecentSignInRequired', error: 'This action requires a recent sign-in. Sign in again and retry.' }, { status: 401 });
    if (failure === 'unavailable') return Response.json({ error: 'Admin access could not be checked. Try again shortly.' }, { status: 503 });
    return unauthorized();
}

export function hasPermission(ctx: ServerAuthContext | null, permissionId: string): boolean {
    if (!ctx || !ctx.isAdmin) return false;
    if (ctx.isCTO) return true;
    return ctx.permissions.includes(permissionId);
}

/** 401/403 helpers so every route answers consistently. */
export function unauthorized() {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
}
export function forbidden(permissionId: string) {
    return Response.json({ error: `Forbidden: requires the "${permissionId}" permission` }, { status: 403 });
}

/** Server-side audit write via the Admin SDK (bypasses rules; actor is server-verified). */
export async function logServerActivity(actorUid: string, actorName: string, action: string, details: Record<string, unknown> = {}) {
    try {
        const { Timestamp } = await import("firebase-admin/firestore");
        await getAdminFirestore().collection("audit_logs").add({
            action,
            actorUid,
            actorName,
            details,
            timestamp: Timestamp.now(),
        });
    } catch {
        // Audit failure must not break the operation itself.
        console.error("[serverAuthz] Audit log write failed");
    }
}
