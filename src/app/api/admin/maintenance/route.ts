import { NextRequest } from 'next/server';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { getAdminAuth, getAdminFirestore } from '@/lib/firebaseAdmin';
import { sessionAccount, SESSION_COOKIE } from '@/lib/workspaceSession';
import { accountScope, isRecent } from '@/lib/accessPolicy';
import { verifyAuthToken } from '@/lib/serverAuth';
import { checkRateLimit } from '@/lib/rateLimit';

const requestSchema = z.discriminatedUnion('step', [
    z.object({ step: z.literal('preview'), action: z.enum(['archive', 'unverified', 'restore', 'transfer', 'repair']), email: z.string().trim().email().max(254).optional() }).strict(),
    z.object({ step: z.literal('apply'), id: z.string().regex(/^[A-Za-z0-9]{20}$/), confirmation: z.string().max(300) }).strict(),
]);
const bad = (error: string, status = 409) => Response.json({error}, {status});
const cap = 25;
const version = (s: FirebaseFirestore.DocumentSnapshot) => `${s.updateTime?.seconds}:${s.updateTime?.nanoseconds}`;
type Entry = { uid: string; revision: string };

export async function POST(req: NextRequest) {
    try {
        const auth = await verifyAuthToken(req);
        if (!auth) return bad('Not found', 404);
        const actor = await sessionAccount(req.cookies.get(SESSION_COOKIE)?.value);
        if (!actor?.isCTO || actor.uid !== auth.uid) return bad('Not found', 404);
        if (!isRecent(auth.authTime, 300)) return bad('Sign in again to confirm your identity. Return here within five minutes.', 401);
        if (process.env.ADMIN_REQUIRE_MFA === 'true' && !auth.mfa) return bad('Second factor required.', 403);
        const parsed = requestSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) return bad('Check the action and confirmation.', 400);
        if (!(await checkRateLimit(auth.uid, 'maintenance', {max: 20, windowMs: 600000})).allowed) return bad('Too many requests. Try again later.', 429);
        const body = parsed.data;
        const db = getAdminFirestore();
        const admins = db.collection('admins');
        const plans = db.collection('_maintenance');
        const archive = db.collection('_profileArchive');
        const users = db.collection('users');
        const queue = db.collection('pending_registrations');
        const audit = db.collection('audit_logs').doc();
        const event = { actorUid: auth.uid, actorName: actor.name, timestamp: Timestamp.now(), source: 'server' };
        if (body.step === 'preview') {
            const {action} = body;
            let entries: Entry[] = [];
            let target = '';
            if (action === 'transfer') {
                if (!body.email) return bad('Enter the successor’s verified email.', 400);
                target = body.email.toLowerCase();
                const result = await admins.where('email','==',target).limit(2).get();
                const doc = result.docs[0];
                if (result.size !== 1 || doc.id === auth.uid || accountScope(doc.data()) !== 'admin' || doc.get('role') === 'CTO') return bad('Choose a different active team member.');
                entries = [{uid:doc.id,revision:version(doc)}];
            } else {
                const source = action === 'repair' ? admins.where('role','==','pending') : action === 'restore' ? archive : action === 'unverified' ? users.where('isVerified','==',false) : users;
                const docs = (await source.limit(100).get()).docs;
                if (docs.length) {
                    const blocked = await db.getAll(...docs.map(d => (action === 'repair' ? queue : action === 'restore' ? users : archive).doc(d.id)));
                    const staff = action === 'repair' ? [] : await db.getAll(...docs.map(d => admins.doc(d.id)));
                    const candidates = docs.filter((d,i) => !blocked[i].exists && !staff[i]?.exists && (action !== 'repair' || !!d.get('email')));
                    entries = candidates.slice(0, cap).map(d => ({uid:d.id,revision:version(d)}));
                }
            }
            if (!entries.length) return bad('No eligible records in the first 100 results. No changes made.');
            if (action === 'unverified') {
                const identities = await getAdminAuth().getUsers(entries.map(({uid}) => ({uid})));
                entries = entries.filter(e => identities.users.some(u => u.uid === e.uid && !u.emailVerified));
                if (!entries.length) return bad('No unverified accounts in this batch.');
            }
            const plan = plans.doc();
            const expiresAt = Timestamp.fromMillis(Date.now() + 120000);
            const confirmation = `${action.toUpperCase()} ${target || entries.length}`;
            const batch = db.batch();
            batch.create(plan, {actor: auth.uid, entries, action, target, confirmation, expiresAt});
            batch.create(audit,{...event,action:'MAINTENANCE_PREVIEW',details:{action,count:entries.length,plan:plan.id}});
            await batch.commit();
            return Response.json({id:plan.id, confirmation, count:entries.length, expires:expiresAt.toMillis(), members:entries.map(e => e.uid)});
        }
        const ref = plans.doc(body.id);
        const result = await db.runTransaction(async tx => {
            const [plan,me] = await tx.getAll(ref,admins.doc(auth.uid));
            const data = plan.data();
            if (!data || data.actor !== auth.uid || !isRecent(auth.authTime,300) || data.expiresAt.toMillis() <= Date.now() || data.confirmation !== body.confirmation || me.get('role') !== 'CTO' || accountScope(me.data()) !== 'admin') return null;
            const { action, entries, target } = data as { action:string; entries:Entry[]; target:string };
            const source = ['transfer','repair'].includes(action) ? admins : action === 'restore' ? archive : users;
            const records = await tx.getAll(...entries.map(e => source.doc(e.uid)));
            if (records.some((r,i) => !r.exists || entries[i].revision !== version(r))) return null;
            if (action === 'transfer') {
                const next = records[0];
                const identity = await getAdminAuth().getUser(next.id);
                if (identity.disabled || !identity.emailVerified || identity.email?.toLowerCase() !== target || accountScope(next.data()) !== 'admin' || next.id === auth.uid) return null;
                if (process.env.ADMIN_REQUIRE_MFA === 'true' && !identity.multiFactor?.enrolledFactors.some(f => f.factorId === 'totp')) return null;
                const fallback = await tx.get(db.collection('club_roles').doc('Activator'));
                if (!fallback.exists) return null;
                tx.update(next.ref, { role:'CTO' });
                tx.update(me.ref, { role:'Activator', approvedAt: Timestamp.now() });
            } else if (action === 'repair') {
                records.forEach(r => tx.create(queue.doc(r.id), {email:r.get('email'), requestedAt:r.get('createdAt') || Timestamp.now()}));
            } else {
                const protectedAccounts = await tx.getAll(...entries.map(e => admins.doc(e.uid)));
                if (protectedAccounts.some(a => a.exists)) return null;
                if (action === 'unverified') {
                    const identities = await getAdminAuth().getUsers(entries.map(({uid}) => ({uid})));
                    if (identities.notFound.length || identities.users.some(u => u.emailVerified)) return null;
                }
                for (const r of records) {
                    if (action === 'restore') tx.create(users.doc(r.id),r.get('profile'));
                    else tx.create(archive.doc(r.id), {profile:r.data(), archivedAt:Timestamp.now(), plan:ref.id});
                    tx.delete(r.ref);
                }
            }
            tx.delete(ref);
            tx.create(audit, {...event,action:`MAINTENANCE_${action.toUpperCase()}`,details:{plan:ref.id,count:entries.length,targets:entries.map(e=>e.uid)}});
            return {action,count:entries.length};
        });
        if (!result) return bad('The preview expired, eligibility changed or confirmation did not match. Review again.');
        return Response.json(result);
    } catch {
        return bad('Operation could not be confirmed. Check the activity log before retrying.', 503);
    }
}
