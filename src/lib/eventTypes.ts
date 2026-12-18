// Missing types on legacy documents are general events. The category never
// changes the configured team size, registration window or approval policy.
export const EVENT_TYPES = ['general', 'workshop', 'talk', 'hackathon'] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export const EVENT_LABELS: Record<EventType, string> = {
    general: 'General', workshop: 'Workshop', talk: 'Tech talk', hackathon: 'Hackathon',
};
export function eventTypeOf(value: unknown): EventType {
    return EVENT_TYPES.find(type => type === value) ?? 'general';
}
