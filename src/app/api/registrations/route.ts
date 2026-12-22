import { NextResponse } from 'next/server';
import { FieldValue, Timestamp, type Transaction, type DocumentReference, type DocumentData } from 'firebase-admin/firestore';
import { verifyAuthToken } from '@/lib/serverAuth';
import { getAdminFirestore } from '@/lib/firebaseAdmin';
import { teamRegistrationSchema } from '@/lib/schemas';
import { checkRateLimit } from '@/lib/rateLimit';
import { getAdminContext, hasPermission, logServerActivity } from '@/lib/serverAuthz';
import { countActiveParticipants, isPublished, registrationPhase } from '@/lib/registrationCapacity';

// Students cannot write registrations, invitations or feedback directly (see firestore.rules).
// Every student-side change goes through this route, which checks it against the caller's verified uid.

class ApiError extends Error {
    constructor(message: string, public status = 400) {
        super(message);
    }
}

type Body = Record<string, unknown>;

const MAX_CHECKIN_FAILURES = 5;
const FEEDBACK_KEYS = ['content', 'activities', 'interaction', 'organization', 'enjoyment', 'knowledgeable'];

const db = () => getAdminFirestore();

function text(body: Body, key: string): string {
    const value = body[key];
    if (typeof value !== 'string' || !value.trim()) throw new ApiError(`Missing ${key}`);
    if (/Id$/.test(key) && !/^[a-zA-Z0-9_-]{1,500}$/.test(value)) throw new ApiError('Invalid identifier.');
    return value.trim();
}

function rating(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) {
        throw new ApiError('Ratings must be whole numbers from 1 to 5');
    }
    return value;
}

async function getProfile(uid: string) {
    const [snap, adminSnap] = await Promise.all([
        db().collection('users').doc(uid).get(),
        db().collection('admins').doc(uid).get(),
    ]);
    if (adminSnap.exists) throw new ApiError('Admin and applicant accounts cannot register as students.', 403);
    if (!snap.exists) throw new ApiError('Complete your profile first.');
    const data = snap.data()!;
    if (typeof data.email !== 'string' || !data.email.toLowerCase().endsWith('@av.students.amrita.edu')) {
        throw new ApiError('A verified college student email is required.', 403);
    }
    return data;
}

async function getEvent(eventId: string) {
    const snap = await db().collection('events').doc(eventId).get();
    if (!snap.exists) throw new ApiError('Event not found', 404);
    return snap.data()!;
}

// The caller's registration for an event: their own doc as leader/individual, else a team they joined.
async function findRegistration(eventId: string, uid: string): Promise<{ ref: DocumentReference; data: DocumentData } | null> {
    const own = await db().collection('registrations').doc(`${eventId}_${uid}`).get();
    if (own.exists && own.data()?.eventId === eventId && own.data()?.userId === uid) return { ref: own.ref, data: own.data()! };

    const member = await db().collection('registrations')
        .where('eventId', '==', eventId)
        .where('participantIds', 'array-contains', uid)
        .limit(1)
        .get();
    return member.empty ? null : { ref: member.docs[0].ref, data: member.docs[0].data() };
}
// A shared event revision serializes insertions even when the registration query
// is empty. Every retry re-reads the clock, roster, event and linked invitation.
type Row = { ref: DocumentReference; data: DocumentData };
function includesUser(row: Row, uid: string) {
    return row.data.userId === uid || row.data.participantIds?.includes(uid);
}
function eligible(event: DocumentData, profile?: DocumentData, hasAdminRecord = false) {
    if (hasAdminRecord) throw new ApiError('Admin and applicant accounts cannot register as students.', 403);
    if (!profile?.rollNo || !profile.mobile || !profile.class) throw new ApiError('A complete student profile is required.');
    if (typeof profile.email !== 'string' || !profile.email.toLowerCase().endsWith('@av.students.amrita.edu')) {
        throw new ApiError('A verified college student email is required.', 403);
    }
    if (event.requireVerified && profile.isVerified !== true) throw new ApiError('A verified profile is required.', 403);
    if (event.eligibleClasses?.length && !event.eligibleClasses.includes(String(profile.class).trim().toUpperCase())) {
        throw new ApiError('Class not eligible for this event.', 403);
    }
    return profile;
}
function fits(event: DocumentData, rows: Row[], candidate: DocumentData) {
    const active = rows.map(r => r.data).filter(r => r.status !== 'waitlisted' && r.status !== 'cancelled');
    if (event.maxTeams && candidate.teamName && active.filter(r => r.teamName).length >= event.maxTeams) return false;
    return !event.maxParticipants || countActiveParticipants([...active, {...candidate, status:'registered'}], event.minTeamSize || 1) <= event.maxParticipants;
}
function placement(event: DocumentData, memberCount: number) {
    return {status: memberCount < (event.minTeamSize || 1) ? 'forming' : 'registered',
        approvalStatus: event.requireApproval ? 'pending' : 'approved'};
}
function promote(tx: Transaction, event: DocumentData, rows: Row[]) {
    if (!event.enableWaitlist || event.status === 'past') return 0;
    let promoted = 0;
    for (const row of rows.filter(r => r.data.status === 'waitlisted' && !r.data.manualWaitlist)
        .sort((a,b) => (a.data.registeredAt?.seconds || 0) - (b.data.registeredAt?.seconds || 0))) {
        if (!fits(event, rows, row.data)) continue;
        const update = placement(event, row.data.participantIds?.length || 1);
        tx.update(row.ref, update);
        Object.assign(row.data, update);
        promoted++;
    }
    return promoted;
}
async function roster<T>(eventId: string, change: (tx: Transaction, event: DocumentData, rows: Row[]) => Promise<T>, admin = false) {
    const ref = db().collection('events').doc(eventId);
    return db().runTransaction(async tx => {
        const event = (await tx.get(ref)).data();
        if (!event || !isPublished(event)) throw new ApiError('Event not found.', 404);
        const snap = await tx.get(db().collection('registrations').where('eventId', '==', eventId));
        const rows = snap.docs.map(d => ({ref:d.ref as DocumentReference, data:d.data()}));
        const result = await change(tx, event, rows);
        if (!admin && registrationPhase(event) !== 'open') throw new ApiError('Registrations are closed.');
        tx.update(ref, {rosterRevision: FieldValue.increment(1)});
        return result;
    });
}
async function register(uid: string, body: Body) {
    const eventId = text(body,'eventId');
    return roster(eventId, async (tx,event,rows) => {
        const [userSnap, adminSnap] = await Promise.all([
            tx.get(db().collection('users').doc(uid)),
            tx.get(db().collection('admins').doc(uid)),
        ]);
        const profile = eligible(event, userSnap.data(), adminSnap.exists);
        if (rows.some(r => includesUser(r,uid))) throw new ApiError('You are already registered for this event.');
        const ref = db().collection('registrations').doc(`${eventId}_${uid}`);
        const entry: DocumentData = {
            id:ref.id, eventId, userId:uid, participantIds:[uid], registeredAt:Timestamp.now(), ...placement(event,1),
            userDetails:{name:profile.displayName || 'Unknown', rollNo:profile.rollNo, class:profile.class,
                section:profile.section || 'Unknown', mobile:profile.mobile},
        };
        if (event.maxTeamSize > 1) {
            const parsed = teamRegistrationSchema.safeParse({teamName:text(body,'teamName')});
            if (!parsed.success) throw new ApiError(parsed.error.issues[0].message);
            if (rows.some(r => r.data.teamName?.trim().toLowerCase() === parsed.data.teamName.toLowerCase())) throw new ApiError('Team name already taken.');
            entry.teamName = parsed.data.teamName;
            entry.teamMembers = [];
        }
        if (!fits(event, rows, entry)) {
            if (!event.enableWaitlist) throw new ApiError('Not enough places available.');
            entry.status = 'waitlisted';
        }
        tx.create(ref,entry);
        return {registrationId:ref.id, waitlisted:entry.status === 'waitlisted'};
    });
}

async function searchStudents(uid: string, body: Body) {
    const eventId = text(body,'eventId');
    const event = await getEvent(eventId);
    const team = (await db().collection('registrations').doc(`${eventId}_${uid}`).get()).data();
    if (registrationPhase(event) !== 'open' || !team?.teamName || team.userId !== uid || team.eventId !== eventId) throw new ApiError('An active team is required.',403);
    const term = text(body, 'term');
    if (term.length < 2) return { students: [] };
    const lower = term.toLowerCase();
    const upper = term.toUpperCase();

    // Exact roll numbers also work beyond the bounded name scan.
    const users = db().collection('users');
    const [exact,snap] = await Promise.all([users.where('rollNo','==',upper).limit(10).get(), users.select('displayName','rollNo','photoURL').limit(500).get()]);
    const students = Array.from(new Map([...exact.docs,...snap.docs].map(d => [d.id,d])).values())
        .filter(d => d.id !== uid)
        .map(d => ({ ...d.data(), uid:d.id }) as { uid: string; displayName?: string; rollNo?: string; photoURL?: string })
        .filter(u => u.displayName?.toLowerCase().includes(lower) || u.rollNo?.toUpperCase().includes(upper))
        .slice(0, 20)
        // Only what the invite list shows; never email or mobile.
        .map(u => ({ uid: u.uid, displayName: u.displayName || '', rollNo: u.rollNo || '', photoURL: u.photoURL || '' }));
    return { students };
}

async function send(uid: string, body: Body, request: boolean) {
    const eventId = text(body,'eventId');
    const registrationId = request ? text(body,'registrationId') : `${eventId}_${uid}`;
    return roster(eventId, async (tx,event,rows) => {
        const team = rows.find(r => r.ref.id === registrationId)?.data;
        if (!team?.teamName || (!request && team.userId !== uid) || team.status === 'cancelled') throw new ApiError('Team not found.');
        const targetUserId = request ? team.userId : text(body,'targetUserId');
        const studentId = request ? uid : targetUserId;
        if (rows.some(r => includesUser(r,studentId))) throw new ApiError('Already registered for this event.');
        if (team.participantIds.length >= event.maxTeamSize) throw new ApiError('Team is full.');
        const pending = await tx.get(db().collection('invitations').where('registrationId','==',registrationId));
        const open = pending.docs.filter(d => d.data().status === 'pending');
        if (open.some(d => [d.data().senderId,d.data().targetUserId].includes(studentId))) throw new ApiError('An invitation is already pending.');
        if (open.length >= event.maxTeamSize * 2) throw new ApiError('Resolve existing invitations first.');
        const ref = db().collection('invitations').doc(request ? `${eventId}_${uid}_req_${registrationId}` : `${eventId}_${studentId}`);
        if ((await tx.get(ref)).exists) throw new ApiError('This student already has an invitation.');
        const [senderUser, senderAdmin, targetUser, targetAdmin] = await Promise.all([
            tx.get(db().collection('users').doc(uid)),
            tx.get(db().collection('admins').doc(uid)),
            tx.get(db().collection('users').doc(targetUserId)),
            tx.get(db().collection('admins').doc(targetUserId)),
        ]);
        const sender = eligible(event, senderUser.data(), senderAdmin.exists);
        const target = eligible(event, targetUser.data(), targetAdmin.exists);
        tx.create(ref,{id:ref.id,eventId,eventTitle:event.title,teamName:team.teamName,registrationId,
            senderId:uid,senderName:sender.displayName || 'Student',targetUserId,targetName:target.displayName || 'Student',
            targetRollNo:target.rollNo,type:request?'request':'invite',status:'pending',createdAt:Timestamp.now()});
        if (request) tx.update(db().collection('registrations').doc(registrationId),{pendingRequests:FieldValue.arrayUnion(uid)});
    });
}
const invite = (uid: string, body: Body) => send(uid,body,false);
const requestJoin = (uid: string, body: Body) => send(uid,body,true);

async function respond(uid: string, body: Body) {
    const ref = db().collection('invitations').doc(text(body,'invitationId'));
    const initial = await ref.get();
    if (initial.data()?.targetUserId !== uid) throw new ApiError('Invitation unavailable.',403);
    return roster(initial.data()!.eventId, async (tx,event,rows) => {
        const snapshot = await tx.get(ref);
        const inv = snapshot.data();
        if (!inv || inv.targetUserId !== uid || inv.status !== 'pending' || !snapshot.updateTime?.isEqual(initial.updateTime!)) throw new ApiError('Invitation changed. Refresh and try again.');
        const team = rows.find(r => r.ref.id === inv.registrationId);
        const request = inv.type === 'request';
        const memberId = request ? inv.senderId : uid;
        if (!team?.data.teamName || team.data.userId !== (request ? uid : inv.senderId)) throw new ApiError('Team no longer available.');
        if (body.response === 'rejected') {
            tx.delete(ref);
            if (request) tx.update(team.ref,{pendingRequests:FieldValue.arrayRemove(memberId)});
            return;
        }
        if (body.response !== 'accepted') throw new ApiError('Invalid response.');
        if (rows.some(r => includesUser(r,memberId))) throw new ApiError('Already registered for this event.');
        const [memberUser, memberAdmin] = await Promise.all([
            tx.get(db().collection('users').doc(memberId)),
            tx.get(db().collection('admins').doc(memberId)),
        ]);
        const profile = eligible(event, memberUser.data(), memberAdmin.exists);
        const participantIds = [...team.data.participantIds, memberId];
        if (participantIds.length > (event.maxTeamSize || 1) || team.data.status === 'cancelled') throw new ApiError('Team unavailable or full.');
        const update = {...placement(event,participantIds.length),participantIds,
            teamMembers:[...(team.data.teamMembers || []), {userId:memberId,name:profile.displayName || 'Student',rollNo:profile.rollNo}],
            pendingRequests:FieldValue.arrayRemove(memberId)};
        if (team.data.status === 'waitlisted') update.status = 'waitlisted';
        else if (!fits(event,rows.filter(r => r !== team),{...team.data,...update})) throw new ApiError('Event is full.');
        tx.update(team.ref,update);
        tx.update(ref,{status:'accepted',respondedAt:Timestamp.now()});
    });
}

async function availableTeams(uid: string, body: Body) {
    const eventId = text(body, 'eventId');
    const event = await getEvent(eventId);
    if (registrationPhase(event) !== 'open') throw new ApiError('Registrations are closed.');
    const maxSize = event.maxTeamSize || 1;

    const snap = await db().collection('registrations').where('eventId', '==', eventId).get();
    const teams = snap.docs
        .map(d => d.data())
        .filter(t => t.teamName
            && 1 + (t.teamMembers?.length || 0) < maxSize
            && (t.pendingRequests?.length || 0) < maxSize
            && !t.participantIds?.includes(uid)
            && !t.pendingRequests?.includes(uid))
        // Only what the "Join a Team" list shows.
        .map(t => ({ id: t.id, teamName: t.teamName, leaderName: t.userDetails?.name || 'Unknown', memberCount: 1 + (t.teamMembers?.length || 0) }));
    return { teams };
}

async function leave(uid: string, body: Body, admin = false, leaderOnly = false) {
    const eventId = text(body,'eventId');
    return roster(eventId, async (tx,event,rows) => {
        const reg = rows.find(r => includesUser(r,uid));
        if (!reg || (body.leaderId && reg.data.userId !== body.leaderId)) throw new ApiError('Registration not found.',404);
        const isTeam = Boolean(reg.data.teamName);
        const isLeader = reg.data.userId === uid;
        if (leaderOnly && (!isLeader || !isTeam)) throw new ApiError('Only leaders can delete teams.',403);
        if (reg.data.status === 'attended' || Object.values(reg.data.attendance || {}).some(Boolean)) throw new ApiError('Cannot change a roster with attendance.');
        const invites = await tx.get(db().collection('invitations').where('registrationId','==',reg.ref.id));
        if (isTeam && !isLeader) {
            const members = reg.data.teamMembers.filter((m: DocumentData) => m.userId !== uid);
            const update = placement(event,members.length+1);
            if (reg.data.status === 'waitlisted') update.status = 'waitlisted';
            tx.update(reg.ref,{...update,teamMembers:members,participantIds:FieldValue.arrayRemove(uid)});
            reg.data.participantIds = reg.data.participantIds.filter((id:string) => id !== uid);
            invites.docs.filter(d => [d.data().senderId,d.data().targetUserId].includes(uid)).forEach(d => tx.delete(d.ref));
            return {leftTeam: true, promoted:promote(tx,event,rows)};
        }
        // Individual or team leader
        invites.forEach(d => tx.delete(d.ref));
        tx.delete(reg.ref);
        return {unregistered:true,promoted:promote(tx,event,rows.filter(r => r !== reg))};
    },admin);
}
async function removeMember(uid:string,body:Body) {
    const leader = text(body,'leaderId');
    const member = text(body,'memberId');
    if (leader === member || (uid !== leader && uid !== member)) throw new ApiError('Not allowed.',403);
    return leave(member,body);
}
const unregister = (uid:string, body:Body) => leave(uid,body);
const deleteTeam = (uid:string, body:Body) => leave(uid,body,false,true);
const removeRegistration = (body:Body) => leave(text(body,'targetUserId'),body,true);

async function review(body:Body) {
    const id = text(body,'registrationId');
    return roster(text(body,'eventId'),async (tx,event,rows) => {
        const reg = rows.find(r => r.ref.id === id);
        if (!reg || reg.data.status === 'attended' || Object.values(reg.data.attendance || {}).some(Boolean)) throw new ApiError('Registration unavailable or already attended.');
        if (body.decision === 'waitlist') {
            tx.update(reg.ref,{status:'waitlisted',manualWaitlist:true,approvalStatus:'pending'});
            return {promoted:promote(tx,event,rows.filter(r => r !== reg))};
        }
        if (body.decision !== 'approve' || (reg.data.participantIds?.length || 1) < (event.minTeamSize || 1)) throw new ApiError('Team is incomplete or decision is invalid.');
        if (!fits(event,rows.filter(r => r !== reg),reg.data)) throw new ApiError('Not enough places.');
        tx.update(reg.ref,{status:'registered',manualWaitlist:false,approvalStatus:'approved'});
        return {approved:true};
    },true);
}

const checkin = (uid:string, body:Body) => markAttendance(uid,body,false);

async function markAttendance(uid:string, body:Body, manual:boolean) {
    const eventId = text(body,'eventId');
    const secretRef = db().collection('event_secrets').doc(eventId);
    const result = await db().runTransaction(async tx => {
        const event = (await tx.get(db().collection('events').doc(eventId))).data();
        const secret = (await tx.get(secretRef)).data();
        if (!event || !isPublished(event) || event.attendanceStatus !== 'active' || !secret?.code ||
            !secret.sessionId || secret.sessionId !== event.attendanceSessionId) throw new ApiError('Attendance is not active for this event.');
        const sessionId = secret.sessionId;
        if (manual && (sessionId !== body.sessionId || !['present','absent'].includes(String(body.decision)))) throw new ApiError('Invalid action or stale session.');
        const snap = await tx.get(db().collection('registrations').where('eventId','==',eventId).where('participantIds','array-contains',uid).limit(1));
        const reg = snap.docs[0];
        const data = reg?.data();
        if (!data || !['registered','attended'].includes(data.status) || data.approvalStatus === 'pending' ||
            (event.requireApproval && data.approvalStatus !== 'approved')) throw new ApiError('An approved registration is required.',403);
        if (!manual) {
            if ((secret.failures?.[uid] || 0) >= MAX_CHECKIN_FAILURES) throw new ApiError('Too many incorrect attempts. Ask an organiser for help.',429);
            if (text(body,'code') !== secret.code) {
                tx.update(secretRef,{[`failures.${uid}`]:FieldValue.increment(1)});
                return null; // Commit the failure counter before returning the error.
            }
        }
        const records = db().collection('attendance_records');
        const record = records.doc(`${sessionId}_${uid}`);
        if (manual && body.decision === 'absent') {
            const history = (await tx.get(records.where('userId','==',uid))).docs.filter(d => d.data().eventId === eventId);
            const current = history.filter(d => d.data().sessionId === sessionId);
            if (!current.length) throw new ApiError('No check-in for this session.');
            const previous = history.filter(d => d.data().sessionId !== sessionId).sort((a,b) => b.data().checkedInAt.seconds - a.data().checkedInAt.seconds)[0];
            current.forEach(d => tx.delete(d.ref));
            tx.update(reg.ref,{[`attendance.${uid}`]:!!previous,[`attendanceSession.${uid}`]:previous?.data().sessionId ?? FieldValue.delete(),
                ...(!data.teamName && !previous ? {status:'registered'} : {})});
        } else {
            if (data.attendanceSession?.[uid] === sessionId || (await tx.get(record)).exists) throw new ApiError('Already checked in for this session.',409);
            const person = uid === data.userId ? data.userDetails : data.teamMembers?.find((m:DocumentData) => m.userId === uid);
            tx.update(reg.ref,{[`attendance.${uid}`]:true,[`attendanceSession.${uid}`]:sessionId,...(!data.teamName ? {status:'attended'} : {})});
            tx.create(record,{id:record.id,eventId,userId:uid,userName:person?.name || 'Student',rollNo:person?.rollNo || '',
                sessionId,manual,teamName:data.teamName ?? null,checkedInAt:Timestamp.now()});
        }
        return {ok:true,sessionId};
    });
    if (!result) throw new ApiError('Incorrect code. Please try again.',403);
    return result;
}

async function feedback(uid: string, body: Body) {
    const eventId = text(body, 'eventId');
    const event = await getEvent(eventId);
    if (!event.isFeedbackOpen && event.feedbackStatus !== 'active') throw new ApiError('Feedback is not open for this event.');

    const reg = await findRegistration(eventId, uid);
    if (!reg) throw new ApiError('You are not registered for this event', 403);
    if (reg.data.status !== 'attended' && !reg.data.attendance?.[uid]) throw new ApiError('Only attendees can give feedback.', 403);
    if (reg.data.feedbackMap?.[uid] || (!reg.data.feedbackMap && reg.data.feedbackSubmitted)) {
        throw new ApiError('You have already submitted feedback.');
    }

    const overallRating = rating(body.overallRating);
    const input = (body.matrixRatings ?? {}) as Record<string, unknown>;
    const matrixRatings = Object.fromEntries(FEEDBACK_KEYS.map(k => [k, rating(input[k])]));
    const opinion = text(body, 'opinion');
    if (opinion.length > 2000) throw new ApiError('Feedback must be under 2000 characters');
    const profile = await getProfile(uid);

    const eventRef = db().collection('events').doc(eventId);
    const feedbackRef = db().collection('feedbacks').doc();
    await db().runTransaction(async (tx) => {
        // Re-check inside the transaction: two concurrent submissions both pass
        // the pre-check above and would otherwise write two feedback docs.
        const regSnap = await tx.get(reg.ref);
        const regData = regSnap.data() || {};
        if (regData.feedbackMap?.[uid] || (!regData.feedbackMap && regData.feedbackSubmitted)) {
            throw new ApiError('You have already submitted feedback.');
        }
        const current = (await tx.get(eventRef)).data() || {};
        if (!isPublished(current) || !(current.isFeedbackOpen || current.feedbackStatus === 'active') ||
            !(regData.userId === uid || regData.participantIds?.includes(uid)) ||
            !(regData.attendance?.[uid] || (!regData.teamName && regData.status === 'attended'))) throw new ApiError('Feedback no longer available.',403);
        const count = current.feedbackCount || 0;

        tx.set(feedbackRef, {
            id: feedbackRef.id,
            eventId,
            registrationId: reg.ref.id,
            userId: uid,
            userName: profile.displayName || 'Unknown',
            overallRating,
            matrixRatings,
            opinion,
            submittedAt: Timestamp.now(),
        });
        tx.update(reg.ref, { feedbackSubmitted: true, [`feedbackMap.${uid}`]: true });
        tx.update(eventRef, {
            avgRating: ((current.avgRating || 0) * count + overallRating) / (count + 1),
            feedbackCount: count + 1,
        });
    });
}

const ACTIONS: Record<string, (uid: string, body: Body) => Promise<unknown>> = {
    register, searchStudents, invite, respond, availableTeams, requestJoin, removeMember, deleteTeam, checkin, feedback,
    unregister,
};

export async function POST(request: Request) {
    const auth = await verifyAuthToken(request);
    if (!auth) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });

    try {
        const body = await request.json().catch(() => null);
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(auth.uid)) throw new ApiError('Unsupported account identifier.',403);
        const actionName = body && typeof body.action === 'string' ? body.action : '';

        // Admin-only action: verified here (server-side) rather than sitting in
        // the student action table. Any signed-in student could previously call
        // it with another student's uid and delete their registration.
        if (actionName === 'removeRegistration' || actionName === 'reviewRegistration' || actionName === 'markAttendance') {
            const ctx = await getAdminContext(request);
            if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
            const scoped = actionName === 'reviewRegistration' ? 'events.approve' : actionName === 'markAttendance' ? 'events.attendance' : null;
            if (!hasPermission(ctx, 'events.manage') && !(scoped && hasPermission(ctx,scoped))) {
                return NextResponse.json({ error: 'Forbidden: requires the "events.manage" permission' }, { status: 403 });
            }
            if (actionName !== 'removeRegistration') {
                const result = actionName === 'reviewRegistration' ? await review(body) : await markAttendance(text(body,'targetUserId'),body,true);
                await logServerActivity(ctx.uid,ctx.name,`event.${actionName}`,{eventId:body.eventId,registrationId:body.registrationId ?? null,
                    targetUserId:body.targetUserId ?? null, decision:body.decision ?? null, sessionId:body.sessionId ?? null});
                return NextResponse.json(result);
            }
            const removed = await removeRegistration(body as Body);
            await logServerActivity(ctx.uid, ctx.name, 'registration.admin_remove', {
                eventId: (body as Body).eventId,
                targetUserId: (body as Body).targetUserId,
                promoted: (removed as { promoted?: number }).promoted ?? 0,
            });
            return NextResponse.json(removed);
        }

        const action = actionName && Object.hasOwn(ACTIONS, actionName) ? ACTIONS[actionName] : undefined;
        if (!action) throw new ApiError('Unknown action');

        // Rate limiting per action per user
        const rateLimitResult = await checkRateLimit(auth.uid, body.action!);

        if (!rateLimitResult.allowed) {
            return NextResponse.json(
                {
                    error: 'Too many requests. Please wait before trying again.',
                    retryAfterMs: rateLimitResult.retryAfterMs,
                },
                {
                    status: 429,
                    headers: {
                        'X-RateLimit-Limit': rateLimitResult.limit.toString(),
                        'X-RateLimit-Remaining': '0',
                        'X-RateLimit-Reset': Math.ceil(rateLimitResult.resetAt / 1000).toString(),
                        'Retry-After': Math.ceil((rateLimitResult.retryAfterMs ?? 0) / 1000).toString(),
                    },
                }
            );
        }

        const result = (await action(auth.uid, body)) ?? { success: true };
        return NextResponse.json(result, {
            headers: {
                'X-RateLimit-Limit': rateLimitResult.limit.toString(),
                'X-RateLimit-Remaining': Math.max(0, rateLimitResult.limit - rateLimitResult.currentCount).toString(),
                'X-RateLimit-Reset': Math.ceil(rateLimitResult.resetAt / 1000).toString(),
            },
        });
    } catch (error) {
        if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
        console.error('Registrations API error:', error);
        return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
    }
}
