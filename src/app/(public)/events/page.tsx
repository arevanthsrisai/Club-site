import { publishDueEvents } from '@/services/eventPublication';
import { Metadata } from 'next';
import EventsClient from './EventsClient';
import { getEvents } from '@/lib/api';

export const metadata: Metadata = {
    title: 'Events',
    description: 'Stay updated with the latest events, workshops, and news from the ReLU AI/ML Club.',
};

export const revalidate = 0;

export default async function EventsPage() {
    await publishDueEvents().catch(() => console.warn("Scheduled events unavailable."));
    const events = await getEvents();
    return <EventsClient events={events} />;
}
