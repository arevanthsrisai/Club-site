import { getAdminFirestore } from '@/lib/firebaseAdmin';
import { isPublished } from '@/lib/registrationCapacity';
import { publicRead } from '@/lib/publicRead';

// Private documents are never placed in the publicly readable events collection
// before their due time. The first events request after the deadline promotes them.
export const publishDueEvents = publicRead(async () => {
    if (process.env.NEXT_PUBLIC_RELU_PREVIEW === 'readonly') return;
    const db = getAdminFirestore();
    const due = await db.collection('event_drafts').where('publishAt','>',0).where('publishAt','<=',Date.now()).get();
    await Promise.all(due.docs.map(doc => db.runTransaction(async tx => {
        const fresh = (await tx.get(doc.ref)).data();
        if (!fresh || fresh.publication !== 'scheduled' || !isPublished(fresh)) return;
        tx.create(db.collection('events').doc(doc.id),{...fresh,publication:'published',publishAt:null});
        tx.delete(doc.ref);
    })));
});
