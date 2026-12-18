import { cache } from 'react';
import { publishDueEvents } from '@/services/eventPublication';
import { getEvent, effectiveEvent } from '@/services/events';
import type { Event } from '@/types';

// Request-local only. Metadata and the initial view share one publication
// check and one read. Do not copy arbitrary legacy fields into the RSC payload.
export const publicEvent = cache(async (id: string): Promise<Event | null> => {
    if (!id || id.includes('/') || id === '.' || id === '..' || id.length > 1500) return null;
    await publishDueEvents().catch(() => console.warn('Scheduled events unavailable.'));
    const source = await getEvent(id);
    if (!source) return null;
    const e = effectiveEvent(source);
    return {
        id, title: e.title, eventType: e.eventType, description: e.description || '',
        fullDescription: e.fullDescription || '', details: e.details ?? [], image: e.image,
        date: e.date, time: e.time, venue: e.venue, startsAt: e.startsAt, endsAt: e.endsAt,
        status: e.status, registrationStatus: e.registrationStatus,
        registrationOpensAt: e.registrationOpensAt, registrationClosesAt: e.registrationClosesAt,
        minTeamSize: e.minTeamSize, maxTeamSize: e.maxTeamSize, maxParticipants: e.maxParticipants,
        enableWaitlist: e.enableWaitlist, requireApproval: e.requireApproval,
        eligibleClasses: e.eligibleClasses, requireVerified: e.requireVerified, rules: e.rules,
        avgRating: e.avgRating, feedbackCount: e.feedbackCount, isFeedbackOpen: e.isFeedbackOpen,
    };
});
