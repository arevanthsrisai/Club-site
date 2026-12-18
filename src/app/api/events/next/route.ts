import { getAdminFirestore } from '@/lib/firebaseAdmin';
import { isPublished } from '@/lib/registrationCapacity';

// This endpoint is the public schedule card only, never personalized data.
// Select fields at the database and project again before sending the result.
async function nextEvent() {
    const snapshot = await getAdminFirestore().collection('events')
        .where('status', 'in', ['ongoing', 'upcoming'])
        .select('title', 'date', 'venue', 'status', 'startsAt', 'endsAt', 'publication', 'publishAt').get();
    const now = Date.now();
    let best: { id: string; status: string; title: string; date: string; venue: string } | null = null;
    let earliest = Infinity;
    for (const item of snapshot.docs) {
        const data = item.data();
        if (!isPublished(data, now) || (data.endsAt && data.endsAt <= now)) continue;
        if (typeof data.title !== 'string' || typeof data.date !== 'string') continue;
        const start = data.startsAt ?? Date.parse(data.date);
        const time = Number.isFinite(start) ? start : Infinity;
        const status = data.status === 'ongoing' || (data.startsAt && data.startsAt <= now) ? 'ongoing' : 'upcoming';
        if (!best || (status === 'ongoing' && best.status !== status) || (status === best.status && time < earliest)) {
            best = { id: item.id, status, title: data.title, date: data.date, venue: typeof data.venue === 'string' ? data.venue : '' };
            earliest = time;
        }
    }
    return best;
}

// Coalesce concurrent first visits per instance. Never reuse a failed read.
let pending: ReturnType<typeof nextEvent> | undefined;
let expires = 0;
export async function GET() {
    if (!pending || Date.now() >= expires) {
        expires = Date.now() + 30_000;
        pending = nextEvent();
    }
    const read = pending;
    try {
        return Response.json(await read, { headers: { 'Cache-Control': 'public, max-age=0, must-revalidate' } });
    } catch {
        if (pending === read) pending = undefined;
        return Response.json({ error: 'Schedule unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
}
