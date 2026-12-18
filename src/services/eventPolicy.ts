import type { EventPolicy } from '@/lib/registrationCapacity';
import { z } from 'zod';
import { EVENT_TYPES } from '@/lib/eventTypes';
import { storedDateToInput, storedTimeToInput } from '@/lib/dateUtils';

declare module '@/types' {
    interface Event extends EventPolicy {}
    interface EventRegistration {
        approvalStatus?: 'pending' | 'approved';
        attendanceSession?: Record<string,string>;
        participantUpdate?: string;
    }
}

const moment = z.number().int().positive().max(8640000000000000).nullable().optional();
const limit = z.number().int().positive().max(100000).nullable().optional();
const fields = z.object({
    eventType:z.enum(EVENT_TYPES).default('general'),
    title:z.string().trim().min(1).max(200), date:z.string().max(80), time:z.string().max(80).optional(),
    venue:z.string().max(500).optional(), description:z.string().max(5000).optional(),
    fullDescription:z.string().max(50000).optional(), details:z.array(z.string().max(2000)).max(100).optional(),
    image:z.string().max(4096).optional(),status:z.enum(['upcoming','ongoing','past']),
    registrationStatus:z.enum(['upcoming','open','closed']), publication:z.enum(['draft','scheduled','published','archived']).default('draft'),
    publishAt:moment, registrationOpensAt:moment, registrationClosesAt:moment,
    maxParticipants:limit,maxTeams:limit,minTeamSize:z.number().int().min(1).max(100).default(1),
    maxTeamSize:z.number().int().min(1).max(100).default(1),enableWaitlist:z.boolean().optional(),
    eligibleClasses:z.array(z.string().trim().min(1).max(80).toUpperCase()).max(100).optional(),
    requireApproval:z.boolean().optional(),requireVerified:z.boolean().optional(),rules:z.string().max(5000).optional(),
});
export const eventInput = fields.transform((e,ctx) => {
    const date = storedDateToInput(e.date);
    const {start,end} = storedTimeToInput(e.time || '');
    const startsAt = date ? Date.parse(`${date}T${start || '00:00'}:00+05:30`) : null;
    const endsAt = date ? Date.parse(`${date}T${end || '23:59'}:00+05:30`) : null;
    const fail = (message:string) => ctx.addIssue({code:'custom',message});
    if (!date && e.publication !== 'draft') fail('Pick an event date.');
    if (date && (!startsAt || !endsAt || startsAt >= endsAt)) fail('Invalid event time range.');
    if (e.publication === 'scheduled' && (!e.publishAt || (endsAt && e.publishAt >= endsAt))) fail('Choose a publication time before the event ends.');
    if (e.registrationClosesAt && e.registrationOpensAt && e.registrationClosesAt <= e.registrationOpensAt) fail('Registration must close after it opens.');
    if (endsAt && (e.registrationOpensAt || 0) >= endsAt) fail('Registration must open before the event ends.');
    if (e.minTeamSize > e.maxTeamSize || (e.maxParticipants && e.maxParticipants < e.maxTeamSize)) fail('Invalid team or participant limits.');
    return {...e,startsAt,endsAt,maxParticipants:e.maxParticipants ?? null,maxTeams:e.maxTeams ?? null,
        publishAt:e.publication === 'scheduled' ? e.publishAt : null};
});
