import { NextResponse } from "next/server";
import { verifyAuthToken } from "@/lib/serverAuth";
import { getAdminContext } from "@/lib/serverAuthz";
import { getStorageConfig, STORAGE_ENV_KEYS } from "@/lib/objectStorage";

/**
 * Read-only capability check so the gallery UI can offer the object-store
 * upload path only when the server is actually configured for it. Reveals no
 * credential material — just the provider name, a boolean, and any missing
 * variable names.
 */
export async function GET(request: Request) {
    const auth = await verifyAuthToken(request);
    if (!auth) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });

    const ctx = await getAdminContext(request);
    if (!ctx?.isAdmin) return NextResponse.json({ error: "Admins only." }, { status: 403 });

    const config = getStorageConfig();
    return NextResponse.json({
        storageConfigured: config !== null,
        provider: config?.provider ?? null,
        missingKeys: config ? [] : STORAGE_ENV_KEYS.b2.filter(k => !process.env[k]),
    }, { headers: { "Cache-Control": "private, no-store" } });
}
