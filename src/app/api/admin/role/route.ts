import { z } from 'zod';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminContext, unauthorized, forbidden } from '@/lib/serverAuthz';
import { getAdminAuth, getAdminFirestore } from '@/lib/firebaseAdmin';
import { normalizeEmail } from '@/lib/normalizeEmail';
import { accountScope } from '@/lib/accessPolicy';
import { isValidPermissionId } from '@/lib/permissions';
import { DEFAULT_ROLES } from '@/lib/roles';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/).refine(v => !['pending','__proto__','constructor','prototype'].includes(v));
const role = z.object({id,label:z.string().trim().min(1).max(80),description:z.string().trim().max(500).optional(),
    rank:z.number().int().min(0).max(9999),limit:z.number().int().positive().nullable(),permissions:z.array(z.string().refine(id => id !== 'roles.manage' && isValidPermissionId(id))).max(100).optional()}).strict();
const command = z.discriminatedUnion('action',[
    z.object({action:z.literal('seed')}), z.object({action:z.literal('save'),role}),
    z.object({action:z.literal('delete'),id}),
    z.object({action:z.enum(['approve','reject','assign','revoke']),uid:id,role:id.optional(),replace:id.optional()}).strict(),
]);

export async function POST(request:Request) {
    const actor = await getAdminContext(request);
    if (!actor) return unauthorized();
    if (!actor.isCTO) return forbidden('CTO');
    const input = await request.json().catch(()=>null);
    const parsed = command.safeParse(input?.action ? input : {action:'save',role:input});
    if (!parsed.success) return Response.json({error:'Invalid access request.'},{status:400});
    const data = parsed.data;
    const db = getAdminFirestore();
    const team = db.collection('admins');
    const roles = db.collection('club_roles');
    const audit = db.collection('audit_logs').doc();
    const now = Timestamp.now();
    try {
        const success = await db.runTransaction(async tx => {
            const me = await tx.get(team.doc(actor.uid));
            if (me.get('role') !== 'CTO' || accountScope(me.data()) !== 'admin') return false;
            if (data.action === 'seed') {
                if (!(await tx.get(roles.limit(1))).empty) return true;
                DEFAULT_ROLES.forEach(({id,...r})=>tx.create(roles.doc(id), {...r,permissions:[]}));
            } else if (data.action === 'save') {
                const {id,permissions,...fields} = data.role;
                const ref = roles.doc(id);
                const current = await tx.get(ref);
                if (id === 'Activator' && fields.limit !== null) return false;
                if (fields.limit && (await tx.get(team.where('role','==',id).where('status','==','active'))).size > fields.limit) return false;
                if (id === 'CTO' && fields.limit !== 1) return false;
                const existing = current.get('permissions');
                const grants = ['CTO','ExCoreMember'].includes(id) ? [] : permissions ?? (Array.isArray(existing) ? existing : []);
                tx.set(ref,{...fields,permissions:[...new Set(grants)]},{merge:true});
            } else if (data.action === 'delete') {
                if (['CTO','Activator','ExCoreMember'].includes(data.id) || !(await tx.get(team.where('role','==',data.id).limit(1))).empty) return false;
                tx.delete(roles.doc(data.id));
            } else {
                const ref = team.doc(data.uid);
                const target = await tx.get(ref);
                if (!target.exists || data.uid === actor.uid || target.get('role') === 'CTO') return false;
                const pending = db.collection('pending_registrations').doc(data.uid);
                if (data.action === 'revoke') {
                    tx.delete(ref); tx.delete(pending);
                } else if (data.action === 'approve' || data.action === 'reject') {
                    // The token-bound pending profile is the source of truth;
                    // a failed secondary registration write must not strand it.
                    if (target.get('role') !== 'pending') return false;
                    if (data.action === 'reject') tx.delete(ref);
                    else {
                        const applicant = await getAdminAuth().getUser(data.uid);
                        const email = normalizeEmail(applicant.email);
                        if (applicant.disabled || !applicant.emailVerified || !email || email !== normalizeEmail(target.get('email'))) return 'unverified';
                        tx.update(ref,{role:'Activator',status:'onboarding',approvedAt:now});
                    }
                    tx.delete(pending);
                } else {
                    if (!data.role || ['CTO','ExCoreMember','pending'].includes(data.role) || accountScope(target.data()) !== 'admin') return false;
                    const roleDoc = await tx.get(roles.doc(data.role));
                    if (!roleDoc.exists) return false;
                    const holders = await tx.get(team.where('role','==',data.role).where('status','==','active'));
                    const limit = roleDoc.get('limit');
                    if (data.replace) {
                        if (data.replace === data.uid || !holders.docs.some(d=>d.id===data.replace)) return false;
                        tx.update(team.doc(data.replace),{role:'Activator'});
                    }
                    if (limit && holders.docs.filter(d=>d.id!==data.uid && d.id!==data.replace).length >= limit) return false;
                    tx.update(ref,{role:data.role});
                }
            }
            tx.create(audit,{actorUid:actor.uid,actorName:actor.name,timestamp:now,source:'server',action:`ACCESS_${data.action.toUpperCase()}`,details:data});
            return true;
        });
        if (success === 'unverified') return Response.json({error:'The applicant must verify their request email before approval.'},{status:409});
        return success ? Response.json({success:true}) : Response.json({error:'Protected role, occupied seat or stale request. Refresh and try again.'},{status:409});
    } catch { return Response.json({error:'Could not update access.'},{status:503}); }
}

export async function DELETE(request:Request) {
    const id = new URL(request.url).searchParams.get('id') ?? (await request.json().catch(()=>null))?.id;
    return POST(new Request(request.url,{method:'POST',headers:request.headers,body:JSON.stringify({action:'delete',id})}));
}
