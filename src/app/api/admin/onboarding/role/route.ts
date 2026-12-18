import { NextRequest, NextResponse } from 'next/server';
import { getAdminContext, logServerActivity, unauthorized } from '@/lib/serverAuthz';
import { getAdminFirestore } from '@/lib/firebaseAdmin';
import { EX_CORE_ROLE, DEFAULT_ROLE_ID } from '@/lib/roles';

// Pending members can enter Ex-Core only. A second request must never turn
// that self-service account into an approved Activator.
export async function POST(request: NextRequest) {
    const ctx = await getAdminContext(request);
    if (!ctx) return unauthorized();
    const target = (await request.json().catch(() => null))?.clubRole;
    if (![EX_CORE_ROLE.id, DEFAULT_ROLE_ID].includes(target)) return NextResponse.json({error:'Invalid role'}, {status:400});
    const db = getAdminFirestore();
    const ref = db.collection('admins').doc(ctx.uid);
    try {
        const previous = await db.runTransaction(async tx => {
            const data = (await tx.get(ref)).data();
            if (!data || data.exCoreAt || data.role !== ctx.role) return null;
            const pending = data.role === 'pending' && [undefined, 'pending', 'onboarding'].includes(data.status);
            const setup = data.status === 'onboarding' && [DEFAULT_ROLE_ID, EX_CORE_ROLE.id].includes(data.role);
            if (!pending && !setup) return null;
            if (target === DEFAULT_ROLE_ID && data.role !== DEFAULT_ROLE_ID) return null;
            tx.update(ref, {role: target, status: 'onboarding'});
            if (target === EX_CORE_ROLE.id) tx.delete(db.collection('pending_registrations').doc(ctx.uid));
            return data.role;
        });
        if (!previous) return NextResponse.json({error:'Approval required.'}, {status:403});
        await logServerActivity(ctx.uid, ctx.name, 'ONBOARDING_ROLE_SET', {previousRole: previous, newRole: target});
        return NextResponse.json({success:true});
    } catch {
        return NextResponse.json({error:'Unable to update role.'}, {status:500});
    }
}
