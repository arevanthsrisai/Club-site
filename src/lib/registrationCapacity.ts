/**
 * Capacity accounting for event registrations.
 *
 * A waitlisted registration is a request for a future place, not an occupied
 * one. Counting waitlisted rows as participants permanently shrinks the event
 * (a freed slot can never be offered to the waitlist), so only registrations
 * that actually hold a place count toward `maxParticipants`.
 */
export interface RegistrationCapacityLike {
    status?: string;
    participantIds?: string[];
}

export function countActiveParticipants(
    registrations: readonly RegistrationCapacityLike[],
    minimum = 1,
): number {
    let total = 0;
    for (const registration of registrations) {
        if (registration.status === "waitlisted" || registration.status === "cancelled") continue;
        const participants = Array.isArray(registration.participantIds)
            ? registration.participantIds.length
            : 0;
        // Legacy individual registrations may lack participantIds.
        total += Math.max(minimum, participants || 1);
    }
    return total;
}
export interface EventPolicy {
    publication?: 'draft' | 'scheduled' | 'published' | 'archived';
    startsAt?: number | null;
    endsAt?: number | null;
    publishAt?: number | null;
    registrationOpensAt?: number | null;
    registrationClosesAt?: number | null;
    maxTeams?: number | null;
    eligibleClasses?: string[];
    requireApproval?: boolean;
    requireVerified?: boolean;
    rules?: string;
    participantUpdate?: string;
}

export function isPublished(event: EventPolicy, now = Date.now()) {
    return event.publication === undefined || event.publication === 'published' ||
        (event.publication === 'scheduled' && !!event.publishAt && now >= event.publishAt);
}

export function registrationPhase(event: EventPolicy & {status?: string; registrationStatus?: string; endsAt?: number | null}, now = Date.now()) {
    if (!isPublished(event, now) || event.status === 'past' || event.registrationStatus === 'closed' ||
        (event.endsAt && now >= event.endsAt) || (event.registrationClosesAt && now >= event.registrationClosesAt)) return 'closed';
    if (event.registrationOpensAt && now < event.registrationOpensAt) return 'upcoming';
    return event.registrationStatus === 'open' || event.registrationOpensAt ? 'open' : 'upcoming';
}
