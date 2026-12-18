import { NextRequest, NextResponse } from "next/server";
import { verifyAuthToken } from "@/lib/serverAuth";
import { getAdminFirestore } from "@/lib/firebaseAdmin";
import { checkRateLimit } from "@/lib/rateLimit";
import { computeAvailability, AVAILABILITY_MESSAGE, persistableAnswers, toDateOrNull, validateSubmission } from "@/lib/forms";
import { accountScope } from "@/lib/accessPolicy";
import { createHash, randomUUID } from "node:crypto";
import type { Form, FormField } from "@/types/forms";
import { canEditResponse, matchesAudience } from "@/lib/forms";
import { Timestamp } from "firebase-admin/firestore";

/**
 * Public form submission endpoint.
 *
 * POST /api/forms/submit  { formId, answers }
 *
 * The server re-checks everything that could have been forged client-side:
 * the form's existence, its availability (status + open/close window),
 * per-field validation against the stored field definitions, duplicate
 * submissions for signed-in users and a per-user/IP rate limit.
 */

const SUBMIT_LIMIT = { max: 8, windowMs: 10 * 60 * 1000, keyPrefix: "formSubmit" } as const;

function clientKey(request: NextRequest, uid: string | null): string {
    if (uid) return uid;
    const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
    return `anon:${ip}`;
}

function fail(status: number, error: string, code?: string) {
    return NextResponse.json({ error, code }, { status });
}

export async function POST(request: NextRequest) {
    try {
        const body = await request.json().catch(() => null);
        const formId = body && typeof body.formId === "string" ? body.formId.trim() : "";
        if (!/^[\w-]{1,80}$/.test(formId)) {
            return NextResponse.json({ error: "Invalid form." }, { status: 400 });
        }

        const auth = await verifyAuthToken(request);
        const uid = auth?.uid ?? null;

        const rl = await checkRateLimit(clientKey(request, uid), "formSubmit", SUBMIT_LIMIT);
        if (!rl.allowed) {
            return NextResponse.json(
                { error: "Too many submissions. Please wait a few minutes and try again." },
                { status: 429, headers: { "Retry-After": String(Math.ceil((rl.retryAfterMs ?? 0) / 1000)) } }
            );
        }

        if (typeof body?.answers !== "object" || !body.answers || Array.isArray(body.answers)) {
            return NextResponse.json({ error: "The answers payload is not valid." }, { status: 400 });
        }

        if (!auth && request.headers.has("authorization")) return fail(401, "Please sign in again.");
        const requestId = body.requestId ?? randomUUID();
        const editId = body.editId ?? null;
        if (typeof requestId !== "string" || !/^[\w-]{16,80}$/.test(requestId) ||
            (editId !== null && (typeof editId !== "string" || !/^[\w-]{1,240}$/.test(editId)))) return fail(400, "Invalid response identifier.");
        const serialized = JSON.stringify(body.answers);
        if (Buffer.byteLength(serialized) > 512000) return fail(413, "Answers and attachments must total less than 500 KiB.");
        const digest = (value: string) => createHash("sha256").update(value).digest("hex");
        const key = digest(JSON.stringify([formId, uid, requestId]));
        const fingerprint = digest(serialized);
        const db = getAdminFirestore();
        const ref = db.collection("forms").doc(formId);
        return await db.runTransaction(async batch => {
            const fd = (await batch.get(ref)).data() as Form | undefined;
            if (!fd) return fail(404, "This form no longer exists.");
            const single = fd.kind === "attendance" || fd.allowMultiple === false || (fd.allowMultiple == null && !!uid);
            if (!uid && (single || fd.restricted || editId)) return fail(401, "Sign in to submit this form.");
            const responses = db.collection("form_submissions");
            const submissionId = editId ?? (single ? `${formId}_${uid}` : key);
            const submissionRef = responses.doc(submissionId);
            const existing = (await batch.get(submissionRef)).data();
            if (editId && !canEditResponse(fd, formId, uid, existing)) return fail(403, "You cannot edit this response.");
            if (existing?.requestKey === key && existing.fingerprint === fingerprint) return NextResponse.json({ ok:true, submissionId });
            if (existing && !editId) return fail(409, "You have already submitted this form.", "ALREADY_SUBMITTED");
            const version = fd.version ?? 1;
            if (body.version != null && body.version !== version) return fail(409, "The form changed. Refresh before submitting.");
            const access = fd.restricted || (editId && !existing?.fieldSnapshot) ? (await batch.get(ref.collection("private").doc("access"))).data() : undefined;
            if (fd.restricted && uid) {
                const admin = (await batch.get(db.collection("admins").doc(uid))).data();
                if (!matchesAudience(access, uid, accountScope(admin) === "admin" ? admin?.role : undefined)) return fail(403, "This form is restricted.");
            }
            const current = fd.restricted ? access?.fields : fd.fields;
            const fields: FormField[] = editId ? existing?.fieldSnapshot ?? access?.legacyFields ?? current : current;
            if (!Array.isArray(fields) || !fields.length) return fail(403, "Form unavailable.");
            const fieldErrors = validateSubmission({ fields }, body.answers);
            if (Object.keys(fieldErrors).length) return NextResponse.json({error:"Check the highlighted fields.",fieldErrors}, {status:400});
            const answers = persistableAnswers(fields, body.answers);
            for (const field of fields) {
                if (field.type !== "student" || !answers[field.id]) continue;
                if (!uid || !(await batch.get(db.collection("users").doc(String(answers[field.id])))).exists) return fail(400, "Select a valid student while signed in.");
            }
            if (single && !editId) {
                const prior = await batch.get(responses.where("formId", "==", formId).where("userId", "==", uid).limit(1));
                if (!prior.empty) return fail(409, "You have already submitted this form.", "ALREADY_SUBMITTED");
            }
            const profile = uid ? (await batch.get(db.collection("users").doc(uid))).data() : null;
            // Re-evaluated after all reads, including on every Firestore retry.
            const opensAt = toDateOrNull(fd.opensAt);
            const closesAt = toDateOrNull(fd.closesAt);
            if ((fd.opensAt && !opensAt) || (fd.closesAt && !closesAt)) return fail(403, "Invalid schedule.");
            const state = computeAvailability({status:fd.status, opensAt:opensAt?.toISOString() ?? null, closesAt:closesAt?.toISOString() ?? null});
            if (state !== "open") return fail(403, AVAILABILITY_MESSAGE[state]);
            const count = fd.submissionCount ?? 0;
            if (!editId && fd.submissionLimit != null && count >= fd.submissionLimit) return fail(409, "Submission limit reached.", "FULL");
            const submission = {
                formId, eventId: editId ? existing?.eventId ?? null : fd.eventId ?? null,
                version: editId ? existing?.version ?? 1 : version, fieldSnapshot: fields,
                answers, requestKey: key, fingerprint, userId: uid,
                userName: String(profile?.displayName || profile?.name || "").slice(0, 100),
                userEmail: auth?.email ?? profile?.email ?? "", reviewStatus: "pending",
                submittedAt: existing?.submittedAt ?? Timestamp.now(), editedAt: editId ? Timestamp.now() : null,
            };
            if (editId) batch.set(submissionRef, submission);
            else {
                batch.create(submissionRef, submission);
                batch.update(ref, { submissionCount: count + 1 });
            }
            return NextResponse.json({ ok:true, submissionId });
        });
    } catch (error) {
        console.error("Form submit error:", error);
        return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
    }
}