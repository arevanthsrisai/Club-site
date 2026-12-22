import { isRecent } from '@/lib/accessPolicy';
import { NextRequest, NextResponse } from "next/server";
import { getAdminAuthorization, hasPermission, authorizationError, forbidden, logServerActivity } from "@/lib/serverAuthz";
import { getAdminFirestore } from "@/lib/firebaseAdmin";
import { randomInt, randomUUID } from 'node:crypto';
import { registrationPhase } from '@/lib/registrationCapacity';
import { FieldValue, Timestamp } from "firebase-admin/firestore";

/**
 * POST /api/admin/events/workflow
 * 
 * Restart, Stop, or Reset workflows (Registration, Attendance, Feedback) for an event.
 * 
 * Body:
 * - eventId: string
 * - workflow: "registration" | "attendance" | "feedback"
 * - action: "restart" | "stop" | "reset"
 * 
 * Restart: Reopen/start the workflow, preserving all historical data.
 * Stop: Close the workflow (mark as stopped/ended).
 * Reset: Clear all data for the selected workflow/event scope.
 */
const STATE_ERRORS = [
    "Event has ended. Update its schedule first.",
    "Workflow too large to reset atomically. Archive the event instead.",
    "Stop attendance before resetting registrations.",
    "Registration is not open. Nothing to stop.",
    "Attendance is not active. Nothing to stop.",
    "Feedback is not open. Nothing to stop.",
    "Registration is already open. Restart is only available when stopped.",
    "Attendance is already active. Stop it first before restarting.",
    "Feedback is already open. Restart is only available when stopped.",
];

export async function POST(request: NextRequest) {
    try {
        const auth = await getAdminAuthorization(request);
        if (!auth.context) return authorizationError(auth.failure);
        const ctx = auth.context;
        const body = await request.json().catch(() => null);
        const attendance = body?.workflow === 'attendance' && ['restart','stop'].includes(body.action) && hasPermission(ctx,'events.attendance');
        if (!hasPermission(ctx, "events.manage") && !attendance) return forbidden("events.manage");
        if (!body || typeof body !== "object") {
            return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
        }

        const { eventId, workflow, action } = body as {
            eventId?: string;
            workflow?: "registration" | "attendance" | "feedback";
            action?: "restart" | "stop" | "reset";
        };

        if (!eventId || typeof eventId !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(eventId)) {
            return NextResponse.json({ error: "Event ID is required." }, { status: 400 });
        }
        if (!workflow || !["registration", "attendance", "feedback"].includes(workflow)) {
            return NextResponse.json({ error: "Valid workflow is required (registration, attendance, or feedback)." }, { status: 400 });
        }
        if (!action || !["restart", "stop", "reset"].includes(action)) {
            return NextResponse.json({ error: "Valid action is required (restart, stop, or reset)." }, { status: 400 });
        }

        const db = getAdminFirestore();
        const eventRef = db.collection("events").doc(eventId);
        const eventDoc = await eventRef.get();

        if (!eventDoc.exists) {
            return NextResponse.json({ error: "Event not found." }, { status: 404 });
        }

        const now = Timestamp.now();

        if (action === "reset") {
            if (!isRecent(auth.authTime)) return authorizationError('recent-sign-in');
            // RESET: Clear all data for the selected workflow
            await db.runTransaction(async (tx) => {
                const event = (await tx.get(eventRef)).data();
                if (!event) throw new Error('Event unavailable.');
                if (workflow === 'registration' && event.attendanceStatus === 'active') throw new Error('Stop attendance before resetting registrations.');
                const regs = await tx.get(db.collection('registrations').where('eventId','==',eventId));
                const targets = workflow === 'registration' ? ['invitations'] : workflow === 'attendance' ? ['attendance_sessions','attendance_records'] : ['feedbacks'];
                const sets = await Promise.all(targets.map(name => tx.get(db.collection(name).where('eventId','==',eventId))));
                if (sets.reduce((n,s) => n+s.size,regs.size) > 490) throw new Error('Workflow too large to reset atomically. Archive the event instead.');
                sets.forEach(s => s.forEach(d => tx.delete(d.ref)));
                if (workflow === 'registration') {
                    regs.forEach(r => tx.delete(r.ref));
                    tx.update(eventRef,{registrationStatus:'upcoming',registrationOpensAt:null,registrationClosesAt:null,registrationResetAt:now});
                } else if (workflow === 'attendance') {
                    regs.forEach(r => tx.update(r.ref,{attendance:FieldValue.delete(),attendanceSession:FieldValue.delete(),
                        ...(r.data().status === 'attended' ? {status:'registered'} : {})}));
                    tx.delete(db.collection('event_secrets').doc(eventId));
                    tx.update(eventRef,{attendanceStatus:'upcoming',attendanceSessionId:null,attendanceResetAt:now});
                } else {
                    regs.forEach(r => tx.update(r.ref,{feedbackSubmitted:false,feedbackMap:FieldValue.delete()}));
                    tx.update(eventRef,{isFeedbackOpen:false,feedbackStatus:'upcoming',feedbackResetAt:now,avgRating:0,feedbackCount:0});
                }
            });

            await logServerActivity(ctx.uid, ctx.name, "event.workflow.reset", {
                eventId,
                workflow,
            });

            return NextResponse.json({ ok: true, message: `${workflow} workflow reset successfully.` });
        } else if (action === "stop") {
            // STOP: Close the workflow (mark as stopped/ended)
            await db.runTransaction(async (tx) => {
                const eventDoc = await tx.get(eventRef);
                const event = eventDoc.data();
                if (!event) throw new Error('Event unavailable.');
                const currentRegStatus = registrationPhase(event);
                const currentAttStatus = event.attendanceStatus ?? 'upcoming';
                const currentFbStatus = event.feedbackStatus ?? (event.isFeedbackOpen ? 'active' : 'upcoming');
                if (workflow === "registration") {
                    if (currentRegStatus !== "open") {
                        throw new Error("Registration is not open. Nothing to stop.");
                    }
                    tx.update(eventRef, {
                        registrationStatus: "closed",
                        registrationStoppedAt: now,
                    });
                } else if (workflow === "attendance") {
                    if (currentAttStatus !== "active") {
                        throw new Error("Attendance is not active. Nothing to stop.");
                    }
                    const sessionId = eventDoc.data()?.attendanceSessionId;
                    if (sessionId) {
                        tx.update(db.collection("attendance_sessions").doc(sessionId), {
                            endedAt: now.toMillis(),
                        });
                    }
                    tx.update(eventRef, {
                        attendanceStatus: "ended", attendanceSessionId: null,
                        attendanceStoppedAt: now,
                    });
                    // Remove the active attendance code so check-ins are blocked
                    tx.delete(db.collection("event_secrets").doc(eventId));
                } else if (workflow === "feedback") {
                    if (!(currentFbStatus === "active" || eventDoc.data()?.isFeedbackOpen === true)) {
                        throw new Error("Feedback is not open. Nothing to stop.");
                    }
                    tx.update(eventRef, {
                        isFeedbackOpen: false,
                        feedbackStatus: "ended",
                        feedbackStoppedAt: now,
                    });
                }
            });

            await logServerActivity(ctx.uid, ctx.name, "event.workflow.stop", {
                eventId,
                workflow,
            });

            return NextResponse.json({ ok: true, message: `${workflow} workflow stopped successfully.` });
        } else {
            // RESTART: Reopen/start the workflow without deleting data
            // Validate current state before allowing restart
            await db.runTransaction(async (tx) => {
                const eventDoc = await tx.get(eventRef);
                const event = eventDoc.data();
                if (!event) throw new Error('Event unavailable.');
                const currentRegStatus = registrationPhase(event);
                const currentAttStatus = event.attendanceStatus ?? 'upcoming';
                const currentFbStatus = event.feedbackStatus ?? (event.isFeedbackOpen ? 'active' : 'upcoming');
                if (workflow === "registration") {
                    if (event.status === 'past' || (event.endsAt && event.endsAt <= Date.now())) throw new Error('Event has ended. Update its schedule first.');
                    // Allow restart when closed (stopped) or upcoming (not-started)
                    // Reject if already open (live)
                    if (currentRegStatus === "open") {
                        throw new Error("Registration is already open. Restart is only available when stopped.");
                    }
                    tx.update(eventRef, {
                        registrationStatus: "open",
                        registrationRestartedAt: now, registrationOpensAt:null, registrationClosesAt:null,
                    });
                } else if (workflow === "attendance") {
                    // Allow restart when ended (stopped) or upcoming (not-started)
                    // Reject if already active (live)
                    if (currentAttStatus === "active") {
                        throw new Error("Attendance is already active. Stop it first before restarting.");
                    }
                    // Generate a new attendance code for the new session
                    const code = String(randomInt(1000,10000));
                    const sessionId = `${eventId}_${randomUUID()}`;
                    tx.set(db.collection("attendance_sessions").doc(sessionId), {
                        id: sessionId,
                        eventId,
                        code,
                        startedAt: now.toMillis(),
                        endedAt: null,
                    });
                    tx.set(db.collection("event_secrets").doc(eventId), { code, sessionId, failures: {} });
                    tx.update(eventRef, {
                        attendanceStatus: "active",
                        attendanceSessionId: sessionId,
                        attendanceRestartedAt: now,
                    });
                } else if (workflow === "feedback") {
                    // Allow restart when ended (stopped) or upcoming (not-started)
                    // Reject if already open (live)
                    if (currentFbStatus === "active" || eventDoc.data()?.isFeedbackOpen === true) {
                        throw new Error("Feedback is already open. Restart is only available when stopped.");
                    }
                    tx.update(eventRef, {
                        isFeedbackOpen: true,
                        feedbackStatus: "active",
                        feedbackRestartedAt: now,
                    });
                }
            });

            await logServerActivity(ctx.uid, ctx.name, "event.workflow.restart", {
                eventId,
                workflow,
            });

            return NextResponse.json({ ok: true, message: `${workflow} workflow restarted successfully.` });
        }
    } catch (err: unknown) {
        // State conflicts are user errors, not server failures. Surface the
        // real message and a 409 instead of a generic 500 (which also hid the
        // reason from the admin UI).
        if (err instanceof Error && STATE_ERRORS.includes(err.message)) {
            return NextResponse.json({ error: err.message }, { status: 409 });
        }
        console.error("Workflow action error:", err);
        return NextResponse.json({ error: "Could not complete the workflow action. Please try again." }, { status: 500 });
    }
}
