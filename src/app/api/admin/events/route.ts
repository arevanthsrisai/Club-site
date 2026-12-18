import {getAdminContext,hasPermission,unauthorized,forbidden,logServerActivity} from '@/lib/serverAuthz';
import {getAdminFirestore} from '@/lib/firebaseAdmin';
import {eventInput} from '@/services/eventPolicy';
import {publishDueEvents} from '@/services/eventPublication';
import {countActiveParticipants,isPublished} from '@/lib/registrationCapacity';
import {Timestamp} from 'firebase-admin/firestore';
import {z} from 'zod';

const lifecycle = z.object({status:z.enum(['upcoming','ongoing','past']).optional(),
    registrationStatus:z.enum(['open','closed','upcoming']).optional(),attendanceStatus:z.literal('ended').optional(),
    isFeedbackOpen:z.boolean().optional(),feedbackStatus:z.enum(['active','ended']).optional()}).strict();
class Conflict extends Error {}
export async function POST(request:Request) {
    const ctx = await getAdminContext(request);
    if (!ctx) return unauthorized();
    const body = await request.json().catch(() => null);
    const grants = body?.action === 'list' ? ['events.view','events.create','events.edit','events.delete','events.approve','events.export','events.attendance']
        : body?.action === 'edit' ? ['events.edit'] : body?.action === 'delete' ? ['events.delete'] : [];
    if (!hasPermission(ctx,'events.manage') && !grants.some(key => hasPermission(ctx,key))) return forbidden('events.manage');
    const db = getAdminFirestore();
    try {
        if (body?.action === 'list') {
            await publishDueEvents();
            const snapshots = await Promise.all(['events','event_drafts'].map(c => db.collection(c).get()));
            return Response.json({events:snapshots.flatMap(s => s.docs.map(d => ({...d.data(),id:d.id})))});
        }
        const eventId = body?.eventId;
        if (typeof eventId !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(eventId) || !['edit','delete','notify','lifecycle'].includes(body.action)) {
            return Response.json({error:'Invalid event action.'},{status:400});
        }
        const live = db.collection('events').doc(eventId);
        const hidden = db.collection('event_drafts').doc(eventId);
        const result = await db.runTransaction(async tx => {
            const [a,b] = await tx.getAll(live,hidden);
            const existing = a.exists ? a : b;
            const old = existing.data();
            if (!old || (a.exists && b.exists)) throw new Conflict('Event unavailable.');
            if (body.action === 'lifecycle') {
                const parsed = lifecycle.safeParse(body.event);
                if (!parsed.success || !a.exists) throw new Conflict('Invalid status change.');
                if (parsed.data.attendanceStatus && old.attendanceStatus === 'active') throw new Conflict('Stop attendance first.');
                tx.update(live,parsed.data);
                return parsed.data;
            }
            const regs = await tx.get(db.collection('registrations').where('eventId','==',eventId));
            if (body.action === 'notify') {
                const message = z.string().trim().min(1).max(1000).safeParse(body.message);
                if (!message.success || regs.size > 450) throw new Conflict('Use 1–1000 characters for at most 450 registrations.');
                regs.forEach(r => tx.update(r.ref,{participantUpdate:message.data}));
                return {notified:regs.size};
            }
            if (body.action === 'delete') {
                if (regs.size || old.attendanceStatus === 'active') throw new Conflict('Archive events with registrations or active attendance.');
                tx.delete(existing.ref);
                tx.delete(db.collection('event_secrets').doc(eventId));
                return {deleted:true};
            }
            const parsed = eventInput.safeParse(body.event);
            if (!parsed.success) throw new Conflict(parsed.error.issues[0].message);
            const next = parsed.data;
            const active = regs.docs.map(r => r.data()).filter(r => r.status !== 'waitlisted' && r.status !== 'cancelled');
            if ((next.maxParticipants && countActiveParticipants(active,next.minTeamSize) > next.maxParticipants) ||
                (next.maxTeams && active.filter(r => r.teamName).length > next.maxTeams)) throw new Conflict('Limit is below reserved capacity.');
            if (regs.size && (next.minTeamSize !== (old.minTeamSize || 1) || next.maxTeamSize !== (old.maxTeamSize || 1) ||
                !!next.requireApproval !== !!old.requireApproval || !!next.requireVerified !== !!old.requireVerified ||
                JSON.stringify(next.eligibleClasses || []) !== JSON.stringify(old.eligibleClasses || []))) throw new Conflict('Team size and eligibility are locked after registration begins.');
            const destination = isPublished(next) ? live : hidden;
            if (old.attendanceStatus === 'active' && (destination === hidden || next.status === 'past')) throw new Conflict('Stop attendance first.');
            if (destination !== existing.ref && destination.path !== existing.ref.path) tx.delete(existing.ref);
            const updated = {...old,...next,updatedAt:Timestamp.now(),updatedBy:ctx.uid};
            delete (updated as Record<string,unknown>).attendanceCode;
            tx.set(destination,updated);
            return {publication:next.publication};
        });
        await logServerActivity(ctx.uid,ctx.name,`event.${body.action}`,{eventId,...result});
        return Response.json({ok:true,...result});
    } catch (error) {
        return Response.json({error:error instanceof Conflict ? error.message : 'Unable to update events.'},{status:error instanceof Conflict ? 409 : 500});
    }
}
