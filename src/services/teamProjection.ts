import { accountScope } from "@/lib/accessPolicy";
import { safeHttpUrl, safePhotoUrl } from "@/lib/publicUrl";
import type { AdminProfile } from "@/types";

/** Only display fields cross the server boundary. Never spread a document or
 * its nested socials. A real account id is needed only to move a team member
 * into Ex-Core; default to a local React key instead. */
export function projectTeamCard(data: Record<string, unknown>, index: number, transferUid?: string): AdminProfile | null {
    if ("exCoreAt" in data || accountScope(data) !== "admin" || typeof data.role !== "string") return null;
    const links = data.socials && typeof data.socials === "object" ? data.socials as Record<string, unknown> : {};
    const socials: NonNullable<AdminProfile["socials"]> = {};
    for (const key of ["linkedin", "github", "instagram"] as const) {
        const raw = links[key];
        const url = typeof raw === "string" && raw.length <= 2048 ? safeHttpUrl(raw) : null;
        if (url) socials[key] = url;
    }
    return {
        uid: transferUid ?? `member-${index}`,
        email: "",
        role: data.role,
        status: "active",
        createdAt: null,
        displayName: typeof data.displayName === "string" && data.displayName.trim() ? data.displayName.trim() : "Team member",
        photoURL: typeof data.photoURL === "string" ? safePhotoUrl(data.photoURL) : null,
        socials,
    };
}
