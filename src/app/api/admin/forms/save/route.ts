import { NextRequest, NextResponse } from "next/server";
import { getAdminContext, hasPermission, unauthorized, forbidden, logServerActivity } from "@/lib/serverAuthz";
import { getAdminFirestore } from "@/lib/firebaseAdmin";
import { normalizeFormPayload } from "@/lib/forms";
import { Timestamp } from "firebase-admin/firestore";

/**
 * Admin Forms API — create or update a form.
 *
 * POST /api/admin/forms/save  { id?: string, form: <normalizeFormPayload input> }
 *
 * Every operation is server-authorized with the events.manage permission and
 * audited. The client (form builder) sends the whole payload; normalizeFormPayload
 * is the shared validation used by both the builder UI and this route.
 */
export async function POST(request: NextRequest) {
    try {
        const ctx = await getAdminContext(request);
        if (!ctx) return unauthorized();


        const body = await request.json().catch(() => null);
        const id = body && typeof body.id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(body.id) ? body.id : null;
        if (!hasPermission(ctx, "events.manage") && !hasPermission(ctx, "forms.manage") && !hasPermission(ctx, id ? "forms.edit" : "forms.create")) return forbidden("forms.manage");
        const result = normalizeFormPayload(body?.form);
        if (!result.ok) {
            return NextResponse.json({ error: result.error }, { status: 400 });
        }
        if (body.id != null && !id) return NextResponse.json({error:"Invalid form ID."},{status:400});
        const { allowedUsers, allowedRoles, ...form } = result.value;
        const { title, status, eventId, fields } = form;
        const restricted = !!(allowedUsers.length || allowedRoles.length);
        if (Buffer.byteLength(JSON.stringify(fields)) > 350000) return NextResponse.json({error:"Form exceeds the question size limit."},{status:413});
        const db = getAdminFirestore();
        const docRef = id ? db.collection("forms").doc(id) : db.collection("forms").doc();
        const privateRef = docRef.collection("private").doc("access");
        const now = Timestamp.now();
        const saved = await db.runTransaction(async tx => {
            const previous = id ? (await tx.get(docRef)).data() : undefined;
            if (id && (!previous || previous.deleting)) return {error:"This form no longer exists.", status:404};
            if (previous && body.form.version !== (previous.version ?? 1)) return {error:"This form changed. Reload before saving.",status:409};
            if (eventId && !(await tx.get(db.collection("events").doc(eventId))).exists) return {error:"The selected event does not exist.",status:400};
            const version = previous ? (previous.version ?? 1) + 1 : 1;
            const oldPrivate = previous ? (await tx.get(privateRef)).data() : null;
            // Preserve pre-versioning responses too, without exposing old fields or allowlists in a public document.
            const legacyFields = oldPrivate?.legacyFields ?? (previous?.restricted ? oldPrivate?.fields : previous?.fields) ?? fields;
            tx.set(privateRef, { allowedUsers, allowedRoles, legacyFields, fields: restricted ? fields : [] });
            tx.set(docRef, {
                ...form, fields: restricted ? [] : fields, restricted, version,
                updatedAt: now, updatedBy: ctx.uid, updatedByName:ctx.name,
                createdAt: previous?.createdAt ?? now, createdBy:previous?.createdBy ?? ctx.uid,
                createdByName: previous?.createdByName ?? ctx.name, submissionCount: previous?.submissionCount ?? 0,
            });
            return {version};
        });
        if ("error" in saved) return NextResponse.json({error:saved.error},{status:saved.status});
        await logServerActivity(ctx.uid, ctx.name, !id ? "form.create" : "form.update", {
            formId: docRef.id,
            title,
            status,
            fields: fields.length,
        });

        return NextResponse.json({ ok: true, id: docRef.id, version:saved.version });
    } catch (err: unknown) {
        if ((err as { handled?: boolean })?.handled) {
            return NextResponse.json({ error: "This form was deleted by someone else." }, { status: 404 });
        }
        console.error("Form save failed");
        return NextResponse.json({ error: "Could not save the form. Please try again." }, { status: 500 });
    }
}