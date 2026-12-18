import { projectTeamCard } from '@/services/teamProjection';
import { Metadata } from 'next';
import AboutClient from './AboutClient';
import { getAdminFirestore } from '@/lib/firebaseAdmin';
import { AdminProfile } from '@/types';
import { ClubRole, withBuiltIns } from '@/lib/roles';

export const metadata: Metadata = {
    title: 'Team & About',
    description: 'The current ReLU team and the founders of the club.',
};

export const revalidate = 0;

// Admin profiles are not publicly readable (they hold DOB and roll numbers),
// so the server picks out the fields the team cards show.
export default async function AboutPage() {
    let team: AdminProfile[] = [];
    let roles: ClubRole[] = withBuiltIns([]);
    try {
        const db = getAdminFirestore();
        const [rolesResult, teamResult] = await Promise.allSettled([
            db.collection('club_roles').select('label','rank','limit').get(),
            db.collection('admins').where('status','==','active').select('role','status','createdAt','approvedAt','exCoreAt','photoURL','displayName','socials').get(),
        ]);
        if (rolesResult.status === 'fulfilled') roles = withBuiltIns(rolesResult.value.docs.map(d => ({...d.data(),id:d.id} as ClubRole)));
        if (teamResult.status === 'fulfilled') team = teamResult.value.docs.map((d,i)=>projectTeamCard(d.data(),i)).filter(m=>m!==null);
    } catch {
        console.error('Team directory unavailable');
    }
    return <AboutClient team={team} roles={roles} />;
}
