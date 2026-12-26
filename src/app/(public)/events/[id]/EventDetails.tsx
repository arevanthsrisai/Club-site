"use client";

import { useState, useEffect } from "react";
import Image from "@/components/ui/DeliveryImage";
import { EVENT_LABELS, eventTypeOf } from '@/lib/eventTypes';
import EventGallery from "@/components/gallery/EventGallery";
import EventActions from '@/components/public/EventActions';
import { effectiveEvent, subscribeToEvent } from "@/services/events";
import { subscribeToEventGallery } from "@/services/gallery";
import { Event, GalleryImage } from "@/types";
import { Calendar, Clock, MapPin, Image as ImageIcon, ArrowLeft, Star } from "lucide-react";
import Link from "next/link";
import Markdown from "@/components/ui/Markdown";

export default function EventDetails({ initial }: { initial: Event }) {
    const [event, setEvent] = useState<Event | null>(initial);
    const [gallery, setGallery] = useState<GalleryImage[]>([]);
    const [galleryLoading, setGalleryLoading] = useState(true);
    const [galleryFailed, setGalleryFailed] = useState(false);
    const [offline, setOffline] = useState(false);

    useEffect(() => {
        // The server supplies the first paint. Keep that content during transient
        // transport failures; an actual removal or revocation must clear it.
        const stop = subscribeToEvent(initial.id, updated => {
            setEvent(updated ? effectiveEvent(updated) : null);
            setOffline(false);
        }, error => {
            if (error.code === 'permission-denied' || error.code === 'unauthenticated') setEvent(null);
            else setOffline(true);
        });
        const stopGallery = subscribeToEventGallery(initial.id, items => {
            setGallery(items);
            setGalleryLoading(false);
        }, () => {
            setGallery([]);
            setGalleryFailed(true);
            setGalleryLoading(false);
        });
        return () => { stop(); stopGallery(); };
    }, [initial.id]);

    if (!event) return (
        <div className="min-h-screen pt-32 flex flex-col items-center justify-center gap-4 text-center px-4">
            <h1 className="public-title">Event not found</h1>
            <p className="text-gray-400">This event may have been removed or the link is incorrect.</p>
            <Link href="/events" className="mt-2 px-6 py-2.5 rounded-full bg-white/10 border border-white/10 hover:bg-white/20 text-white text-sm font-bold transition-colors">
                Browse all events
            </Link>
        </div>
    );

    return (
        <div className="min-h-screen pt-32 md:pt-36 pb-12 px-4">
            <div className="max-w-6xl mx-auto">
                <Link href="/events" className="inline-flex min-h-11 items-center gap-2 text-gray-400 hover:text-white transition-colors text-sm font-medium">
                    <ArrowLeft size={18} /> Back to Events
                </Link>

                {offline && <p role="status">Live updates are unavailable. Reload to retry.</p>}
                <div className="event-cover relative flex items-end pt-28 w-full min-h-[20rem] md:min-h-[26rem] rounded-3xl overflow-hidden mb-12 shadow-2xl shadow-blue-900/20">
                    <Image
                        src={event.image || "/images/banner.png"}
                        alt={event.title}
                        fill
                        sizes="min(calc(100vw - 32px), 1152px)"
                        priority
                        className="object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black via-black/75 to-transparent" />

                    <div className="relative p-5 md:p-12 w-full">
                        <span className="type-chip mb-3">{EVENT_LABELS[eventTypeOf(event.eventType)]}</span>
                        <h1 className="text-3xl sm:text-4xl md:text-6xl font-bold text-white mb-4 leading-tight">{event.title}</h1>

                        <div className="flex flex-wrap gap-2 md:gap-6">
                            <div className="flex items-center gap-2 text-gray-300 bg-white/10 px-4 py-2 rounded-full">
                                <Calendar size={20} className="text-blue-400" />
                                <span>{event.date}</span>
                            </div>
                            <div className="flex items-center gap-2 text-gray-300 bg-white/10 px-4 py-2 rounded-full">
                                <Clock size={20} className="text-purple-400" />
                                <span>{event.time || 'Time TBD'}</span>
                            </div>
                            <div className="flex items-center gap-2 text-gray-300 bg-white/10 px-4 py-2 rounded-full">
                                <MapPin size={20} className="text-red-400" />
                                <span>{event.venue || 'Venue TBD'}</span>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Details Section */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-12 mb-16">
                    <div className="lg:col-span-2 max-w-none text-lg">
                        <h2 className="text-white font-bold text-2xl mb-4">About the Event</h2>
                        {/* Shared renderer: same safe pipeline + styling as the admin
                            preview; plain text still renders as plain paragraphs. */}
                        <Markdown>{event.fullDescription || event.description}</Markdown>

                        {event.details && event.details.length > 0 && (
                            <div className="mt-8">
                                <h3 className="text-white font-bold text-xl mb-4">Highlights</h3>
                                <ul className="space-y-2">
                                    {event.details.map((item, idx) => (
                                        <li key={idx} className="flex items-start gap-3">
                                            <span className="mt-2.5 w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
                                            <div className="min-w-0">
                                                <Markdown className="text-base">{item}</Markdown>
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            </div>

                        )}
                    </div>

                    {/* Sidebar */}
                    <div className="space-y-6">
                        <EventActions event={event}/>
                        <Link className="inline-flex bg-blue-600 px-4 py-3 rounded-xl text-white" href={`/events?event=${encodeURIComponent(event.id)}`}>Registration & attendance</Link>
                        {/* Rating for past events */}
                        {event.status === 'past' && event.avgRating != null && event.avgRating > 0 && (
                            <div className="bg-white/5 border border-white/10 rounded-2xl p-6">
                                <h3 className="text-white font-bold text-lg mb-3">Community Rating</h3>
                                <div className="flex items-center gap-2 mb-2">
                                    {[1, 2, 3, 4, 5].map((star) => (
                                        <Star
                                            key={star}
                                            size={22}
                                            className={star <= Math.round(event.avgRating!) ? 'text-yellow-400' : 'text-gray-600'}
                                            fill={star <= Math.round(event.avgRating!) ? 'currentColor' : 'none'}
                                        />
                                    ))}
                                </div>
                                <p className="text-yellow-400 font-bold text-2xl">{event.avgRating.toFixed(1)} <span className="text-gray-500 text-sm font-normal">/ 5.0</span></p>
                                <p className="text-gray-500 text-sm mt-1">{event.feedbackCount || 0} {event.feedbackCount === 1 ? 'review' : 'reviews'}</p>
                            </div>
                        )}
                    </div>
                </div>

                {/* Gallery Section */}
                {gallery.length > 0 && (
                    <div className="border-t border-white/10 pt-16">
                        <h2 className="text-3xl font-bold text-white mb-8 flex items-center gap-3">
                            <ImageIcon className="text-yellow-400" /> Event Gallery
                        </h2>

                        <EventGallery items={gallery} />
                    </div>
                )}

            {galleryLoading && <p role="status" className="text-center text-gray-400">Loading gallery…</p>}
            {galleryFailed && <p role="status">Gallery unavailable. Reload to retry.</p>}
            {!galleryLoading && !galleryFailed && gallery.length === 0 && (
                    <div className="border-t border-white/10 pt-16 text-center text-gray-500">
                        <p>No photos or videos uploaded for this event yet.</p>
                    </div>
                )}

            </div>
        </div>
    );
}