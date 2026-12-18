import { getAdminFirestore } from "@/lib/firebaseAdmin";
import { getAdminContext, hasPermission, unauthorized, forbidden } from "@/lib/serverAuthz";
import { projectTeamCard } from "@/services/teamProjection";

export const dynamic = "force-dynamic";

// Read-only directory for approved members. Firestore cannot redact fields
// on read, so never grant a normal directory viewer an admins list query.
export async function GET(request: Request) {
    const context = await getAdminContext(request);
    if (!context) return unauthorized();
    if (!context.isAdmin) return forbidden("active team member");
    const mayTransfer = hasPermission(context, "excore.manage");
    try {
        const snapshot = await getAdminFirestore().collection("admins")
            .where("status", "==", "active")
            .select("role", "status", "displayName", "photoURL", "socials", "exCoreAt", "createdAt", "approvedAt")
            .get();
        const members = snapshot.docs.map((doc, index) =>
            projectTeamCard(doc.data(), index, mayTransfer ? doc.id : undefined)
        ).filter(member => member !== null);
        return Response.json({ members }, { headers: { "Cache-Control": "private, no-store" } });
    } catch {
        return Response.json({ error: "Directory unavailable." }, { status: 503 });
    }
}
