import { notFound } from 'next/navigation';
import EventDetails from './EventDetails';
import { publicEvent } from './publicEvent';

export const dynamic = 'force-dynamic';

export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    const event = await publicEvent(id);
    if (!event) notFound();
    return <EventDetails key={id} initial={event} />;
}
