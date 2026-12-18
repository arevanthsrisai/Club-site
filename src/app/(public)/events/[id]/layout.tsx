import { publicEvent } from './publicEvent';
import { Metadata } from "next";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
    const { id } = await params;
    const event = await publicEvent(id);
    if (!event) return { title: "Event Not Found" };
    return { title: event.title, description: event.description };
}

export default function Layout({ children }: { children: React.ReactNode }) {
    return children;
}
