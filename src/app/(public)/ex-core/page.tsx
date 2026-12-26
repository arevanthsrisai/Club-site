import { Metadata } from 'next';
import ExCoreClient from './ExCoreClient';
import { getAdminFirestore } from '@/lib/firebaseAdmin';
import type { ExCoreMember } from '@/lib/excore';
import { publicRead } from '@/lib/publicRead';

export const metadata: Metadata = {
    title: 'Ex-Core',
    description: 'Former ReLU Core members and Activators, by the tenure recorded in their role history.',
};

export const revalidate = 0;

// Only the public fields the client renders, as plain JSON-serializable data —
// Firestore Timestamps and doc prototypes cannot cross into a Client Component.
function toPlainMember(doc: { id: string; data: () => Record<string, unknown> }): ExCoreMember {
    const d = doc.data();
    return {
        id: doc.id,
        name: typeof d.name === 'string' ? d.name : '',
        photoURL: typeof d.photoURL === 'string' ? d.photoURL : null,
        bio: typeof d.bio === 'string' ? d.bio : undefined,
        socials: (d.socials ?? {}) as ExCoreMember['socials'],
        memberType: d.memberType === 'activator' ? 'activator' : 'core',
        // Legacy records carry exCoreBatch (never written anymore); lib/excore
        // reads it only as a tenure fallback for members without history.
        exCoreBatch: d.exCoreBatch,
        roleHistory: Array.isArray(d.roleHistory)
            ? (d.roleHistory as ExCoreMember['roleHistory'])
            : [],
        displayOrder: typeof d.displayOrder === 'number' ? d.displayOrder : 0,
        linkedUserId: null,
    };
}

const readMembers = publicRead(async () => {
    const snap = await getAdminFirestore().collection('ex_core_members')
        .select('name', 'photoURL', 'bio', 'socials', 'memberType', 'exCoreBatch', 'roleHistory', 'displayOrder').get();
    return snap.docs.map(toPlainMember);
}, 20_000);

/**
 * Public Ex-Core page: former Core members & Activators by tenure year.
 * Reads only the public ex_core_members collection server-side.
 */
export default async function ExCorePage() {
    let members: ExCoreMember[] = [];
    try {
        members = await readMembers();
    } catch (error) {
        console.error('Failed to load Ex-Core members:', error);
    }
    return <ExCoreClient members={members} />;
}
