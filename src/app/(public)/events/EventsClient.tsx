"use client";
import { EVENT_TYPES, EVENT_LABELS, eventTypeOf } from '@/lib/eventTypes';

import { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import Modal from "@/components/ui/Modal";
import Image from "next/image";
import { Calendar, Clock, MapPin, ExternalLink, X, Check, AlertCircle, Loader2, MessageSquare, CheckCircle, Star, Users, Search, Trash2 } from "lucide-react";
import { Event } from "@/types";
import { useAuth } from "@/lib/auth";
import { useRouter } from "next/navigation";
import { subscribeToEvents, registerForEvent, checkRegistrationStatus, getUserProfile, unregisterFromEvent } from "@/lib/api";
import EventActions from '@/components/public/EventActions';
import { effectiveEvent } from '@/services/events';
import { useToast } from "@/components/ui/Toast";

const Markdown = dynamic(() => import("@/components/ui/Markdown"));
const CheckInModal = dynamic(() => import("@/components/public/CheckInModal"));
const FeedbackModal = dynamic(() => import("@/components/public/FeedbackModal"));
const TeamRegistrationModal = dynamic(() => import("@/components/public/TeamRegistrationModal"));

export default function EventsClient({ events: initialEvents }: { events: Event[] }) {
    const { user } = useAuth();
    const router = useRouter();
    const toast = useToast();

    const [source, setEvents] = useState<Event[]>(initialEvents);
    const [events, setVisible] = useState<Event[]>(initialEvents);
    const [typeFilter,setTypeFilter] = useState('all');
    const [sort,setSort] = useState('featured');
    useEffect(() => {
        const tick = () => setVisible(source.map(effectiveEvent));
        tick();
        const timer = window.setInterval(tick,30000);
        return () => window.clearInterval(timer);
    },[source]);
    useEffect(() => {
        const id = new URLSearchParams(window.location.search).get('event');
        if (!id) return;
        const match = source.find(e => e.id === id);
        if (match) { setSelectedEvent(effectiveEvent(match)); window.history.replaceState(null,'','/events'); }
    },[source]);
    const [selectedEvent, setSelectedEvent] = useState<Event | null>(null);
    const [filter, setFilter] = useState<"all" | "upcoming" | "ongoing" | "past">("all");
    const [query, setQuery] = useState("");

    // Real-time Subscription
    useEffect(() => {
        const unsubscribe = subscribeToEvents((updatedEvents) => {
            setEvents(updatedEvents);
        });
        return () => unsubscribe();
    }, []);

    // Registration State
    const [registering, setRegistering] = useState(false);
    const [registration, setRegistration] = useState<any | null>(null); // Stores full registration object
    const [registrationError, setRegistrationError] = useState("");
    const [checkingStatus, setCheckingStatus] = useState(false);
    const [unregistering, setUnregistering] = useState(false);
    const [confirmUnregister, setConfirmUnregister] = useState(false);

    const [showCheckIn, setShowCheckIn] = useState(false);
    const [showFeedback, setShowFeedback] = useState(false);

    // Live events first, then upcoming (soonest first), then past (most recent first).
    // Dates are free text from the admin form (e.g. "August 27, 2026"); unparseable ones sort last.
    const q = query.trim().toLowerCase();
    const filteredEvents = useMemo(() => {
        const STATUS_ORDER = { ongoing: 0, upcoming: 1, past: 2 };
        const time = (date: string) => Date.parse(date) || Infinity;
        return events

        .filter((event) => {
            if (typeFilter !== 'all' && eventTypeOf(event.eventType) !== typeFilter) return false;
            if (filter === "all") return true;

            return event.status === filter;
        })
        .filter((event) => !q
            || EVENT_LABELS[eventTypeOf(event.eventType)].toLowerCase().includes(q)
            || event.title.toLowerCase().includes(q)
            || (event.description || "").toLowerCase().includes(q)
            || (event.venue || "").toLowerCase().includes(q))
        .sort((a, b) => sort === 'title' ? a.title.localeCompare(b.title) : sort === 'earliest' ? time(a.date)-time(b.date) : sort === 'latest' ? time(b.date)-time(a.date) : STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
            || (a.status === "past" ? time(b.date) - time(a.date) : time(a.date) - time(b.date)));
    }, [events, filter, q, sort, typeFilter]);

    // Initial check when selecting an event


    const selectedEventId = selectedEvent?.id;
    const checkStatus = useCallback(async () => {
        if (!selectedEventId || !user) return;
        setCheckingStatus(true);
        try {
            const reg = await checkRegistrationStatus(selectedEventId, user.uid);
            setRegistration(reg);
        } catch (e) {
            console.error(e);
        } finally {
            setCheckingStatus(false);
        }
    }, [selectedEventId, user]);

    // Keep the open event in sync with live updates (e.g. feedback being opened)
    useEffect(() => {
        setSelectedEvent((current) => {
            if (!current) return current;
            const updated = events.find(e => e.id === current.id);
            if (!updated) return null;
            return updated && JSON.stringify(updated) !== JSON.stringify(current) ? updated : current;
        });
    }, [events]);

    // Initial check when selecting an event
    useEffect(() => {
        if (selectedEvent && user) {
            checkStatus();
        } else {
            setRegistration(null);
        }
    }, [selectedEvent, user, checkStatus]);

    const [showTeamModal, setShowTeamModal] = useState(false);
    const [currentUserProfile, setCurrentUserProfile] = useState<any>(null);

    const handleRegisterClick = async () => {
        if (!user) {
            router.push(`/auth/login?redirect=/events`);
            return;
        }

        if (!selectedEvent) return;

        setRegistering(true);
        // Fetch Profile First
        try {
            const userProfile = await getUserProfile(user.uid);
            if (!userProfile || !userProfile.class) {
                setRegistrationError("Please complete your profile first.");
                setTimeout(() => router.push("/profile?onboarding=true"), 2000);
                setRegistering(false);
                return;
            }
            setCurrentUserProfile(userProfile);

            // Check if Team Event
            if ((selectedEvent.maxTeamSize || 1) > 1) {
                setShowTeamModal(true);
                setRegistering(false); // Stop "loading" spinning on button, modal handles its own loading
            } else {
                // Individual Registration
                await handleDirectRegistration(userProfile);
            }
        } catch (e: any) {
            console.error(e);
            setRegistrationError("Failed to fetch profile.");
            setRegistering(false);
        }
    };

    const handleDirectRegistration = async (userProfile: any) => {
        if (!selectedEvent || !user) return;
        try {
            await registerForEvent(selectedEvent.id);
            checkStatus();
        } catch (e: any) {
            setRegistrationError(e.message || "Failed to register.");
        } finally {
            setRegistering(false);
        }
    }

    const handleTeamRegistration = async (teamName: string) => {
        if (!selectedEvent || !user) return;
        await registerForEvent(selectedEvent.id, teamName);
        checkStatus();
        // Don't close modal here, let the user close it after inviting members
    };

    const handleViewTeam = async () => {
        if (!user) return;
        try {
            const userProfile = await getUserProfile(user.uid);
            if (userProfile) {
                setCurrentUserProfile(userProfile);
                setShowTeamModal(true);
            }
        } catch (e) {
            console.error(e);
        }
    };

    const handleUnregister = async () => {
        if (!user || !selectedEvent) return;
        setUnregistering(true);
        try {
            await unregisterFromEvent(selectedEvent.id);
            setConfirmUnregister(false);
            checkStatus();
            toast.success("You have unregistered from the event.");
        } catch (e: any) {
            setRegistrationError(e.message || "Failed to unregister.");
        } finally {
            setUnregistering(false);
        }
    };

    // Helper to render the correct action button
    const renderActionButton = () => {
        if (!selectedEvent) return null;
        if (checkingStatus) {
            return (
                <button disabled className="px-8 py-3 bg-white/5 rounded-xl text-white font-bold flex items-center justify-center">
                    <Loader2 className="animate-spin mr-2" size={20} /> Checking Status...
                </button>
            );
        }

        // Helper to determine if current user attended
        const isAttended = user && registration && (
            registration.status === 'attended' ||
            (registration.attendance && registration.attendance[user.uid])
        );

        // Check Feedback Submission status (Refined for Teams)
        const isFeedbackSubmitted = user && registration && (
            (registration.feedbackMap && registration.feedbackMap[user.uid]) ||
            (!registration.feedbackMap && registration.feedbackSubmitted) // older registrations without feedbackMap
        );

        // 1. Check Feedback Phase (Prioritized if Active)
        if (selectedEvent.isFeedbackOpen || selectedEvent.feedbackStatus === 'active') {
            // Only ATTENDED students can give feedback
            if (isAttended && !isFeedbackSubmitted) {
                return (
                    <button
                        onClick={() => setShowFeedback(true)}
                        className="px-8 py-3 bg-yellow-500 hover:bg-yellow-400 text-black rounded-xl font-bold shadow-lg shadow-yellow-500/20 transition-all flex items-center justify-center gap-2"
                    >
                        <MessageSquare size={20} /> Give Feedback
                    </button>
                );
            } else if (isFeedbackSubmitted) {
                return (
                    <Link
                        href={`/events/${selectedEvent.id}`}
                        className="px-8 py-3 bg-white/10 hover:bg-white/20 border border-white/10 text-white rounded-xl font-bold transition-all flex items-center justify-center gap-2"
                    >
                        View Event Gallery & Report <ExternalLink size={18} />
                    </Link>
                );
            }
        }

        // 2. Check Attendance Phase (Prioritized if Code is Active)
        // Starting an event does not open attendance; an admin starts it separately from the Forms page.
        const isAttendanceActive = selectedEvent.attendanceStatus === 'active';

        if (isAttendanceActive && registration && registration.approvalStatus !== 'pending') {
            if (isAttended && user && registration.attendanceSession?.[user.uid] === selectedEvent.attendanceSessionId) {
                return (
                    <button disabled className="px-8 py-3 bg-green-500/20 text-green-400 border border-green-500/30 rounded-xl font-bold flex items-center justify-center gap-2 cursor-default">
                        <Check size={20} /> Checked In
                    </button>
                );
            } else if (registration.status === 'registered' || registration.status === 'attended') {
                // But if local logic fails, this catches it.
                return (
                    <button
                        onClick={() => setShowCheckIn(true)}
                        className="px-8 py-3 bg-purple-600 hover:bg-purple-500 text-white rounded-xl font-bold shadow-lg shadow-purple-500/20 transition-all flex items-center justify-center gap-2"
                    >
                        <CheckCircle size={20} /> Check In Now
                    </button>
                );
            }
        }

        // 3. Registration Phase (Already Registered)
        if (registration) {
            const label = registration.status === 'waitlisted' ? 'Waitlisted' : registration.approvalStatus === 'pending' ? 'Awaiting organizer approval' : isAttended ? 'Checked in' : 'Registration confirmed';
            if (registration.status === 'forming') {
                return (
                    <div className="flex flex-col gap-2 items-center w-full sm:w-auto">
                        <button
                            onClick={handleRegisterClick} // Re-uses profile fetch logic to open modal
                            className="px-8 py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold shadow-lg shadow-blue-500/20 transition-all flex items-center justify-center gap-2"
                        >
                            <Users size={20} /> Manage Team (Forming)
                        </button>
                        <span className="text-xs text-yellow-400 font-medium">
                            Waiting for members to accept invites
                        </span>
                    </div>
                );
            }

            // Check for Team Details (applies to 'registered' and 'attended')
            if (registration.teamName) {
                return (
                    <div className="flex flex-col gap-2 items-center w-full sm:w-auto">
                        <button
                            onClick={handleViewTeam}
                            className="px-8 py-3 bg-white/10 hover:bg-white/20 text-white border border-white/10 rounded-xl font-bold transition-all flex items-center justify-center gap-2"
                        >
                            <Users size={20} /> View Team
                        </button>
                        <span className="text-xs text-green-400 font-medium flex items-center gap-1">
                            <Check size={12} /> {label}
                        </span>
                    </div>
                );
            }

            // Default fallback for Individual or Team-without-name (unlikely)
            return (
                <div className="flex flex-col gap-2 items-center w-full sm:w-auto">
                    <button
                        onClick={() => { setRegistrationError(""); setConfirmUnregister(true); }}
                        disabled={unregistering || selectedEvent.registrationStatus !== "open" || !!isAttended}
                        className="px-8 py-3 bg-red-500/10 text-red-400 border border-red-500/20 rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-red-500/20 transition-colors"
                    >
                        <Trash2 size={20} /> Unregister
                    </button>
                    <span className="text-xs text-green-400 font-medium flex items-center gap-1">
                        <Check size={12} /> {label}
                    </span>
                </div>
            );
        }

        // 4. Not Registered - Check Open Status (Prioritized over Past Status)

        if (selectedEvent.registrationStatus === 'open') {
            return (
                <div className="flex flex-col gap-2 w-full sm:w-auto">
                    <button
                        onClick={handleRegisterClick}
                        disabled={registering}
                        className="px-8 py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold shadow-lg shadow-blue-500/20 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                        {registering ? <Loader2 className="animate-spin" size={20} /> : user ? "Register Now" : "Sign in to register"}
                    </button>
                    {registrationError && (
                        <p className="text-red-400 text-sm flex items-center gap-2">
                            <AlertCircle size={16} /> {registrationError}
                        </p>
                    )}
                </div>
            );
        }

        // 5. Past event: only for 'past' status, not 'ongoing'
        if (selectedEvent.status === 'past') {
            return (
                <Link
                    href={`/events/${selectedEvent?.id}`}
                    className="px-8 py-3 bg-white/10 hover:bg-white/20 border border-white/10 text-white rounded-xl font-bold transition-all flex items-center justify-center gap-2"
                >
                    View Event Gallery & Report <ExternalLink size={18} />
                </Link>
            );
        }

        // 6. Closed / Upcoming
        if (selectedEvent.registrationStatus === 'closed') {
            return (
                <button disabled className="px-8 py-3 bg-red-500/10 text-red-500 border border-red-500/20 rounded-xl font-bold flex items-center justify-center gap-2 cursor-not-allowed">
                    <X size={20} /> Registrations Closed
                </button>
            );
        } else {
            // Upcoming
            return (
                <button disabled className="px-8 py-3 bg-white/5 text-gray-400 border border-white/10 rounded-xl font-bold flex items-center justify-center gap-2 cursor-not-allowed">
                    <Clock size={20} /> Upcoming
                </button>
            );
        }
    };

    return (
        <div className="min-h-screen pt-32 md:pt-36 pb-12 px-4">
            {/* Header */}
            <div className="text-center mb-8 relative">
                <h1 className="public-title mb-4">
                    Events & Workshops
                </h1>
                <p className="text-gray-400 max-w-2xl mx-auto text-lg relative z-10">
                    Join us for hands-on sessions, tech talks, and hackathons.
                </p>
            </div>

            {/* Filters */}
            <div className="event-tools">
                <select aria-label="Event type" value={typeFilter} onChange={e=>setTypeFilter(e.currentTarget.value)}>
                    <option value="all">All types</option>
                    {EVENT_TYPES.map(type => <option value={type} key={type}>{EVENT_LABELS[type]}</option>)}
                </select>
                <select aria-label="Sort events" className="min-h-11 rounded-xl bg-zinc-900 px-3" value={sort} onChange={e => setSort(e.target.value)}>
                    <option value="featured">Live first</option><option value="earliest">Earliest</option><option value="latest">Latest</option><option value="title">Title A–Z</option>
                </select>
                <div role="group" aria-label="Filter events" className="flex flex-wrap justify-center gap-2">
                    {(["all", "upcoming", "ongoing", "past"] as const).map((f) => (
                        <button
                            key={f}
                            aria-pressed={filter === f}
                            onClick={() => setFilter(f)}
                            className={`
                                min-h-11 px-4 py-2 rounded-full text-sm font-medium transition-colors capitalize
                                ${filter === f
                                    ? "bg-blue-600 text-white shadow-[0_0_20px_rgba(37,99,235,0.3)]"
                                    : "bg-white/5 text-gray-400 hover:bg-white/10 hover:text-white"
                                }
                            `}
                        >
                            {f}
                        </button>
                    ))}
                </div>
                <div className="relative w-full sm:w-auto flex-1 max-w-xs">
                    <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" aria-hidden="true" />
                    <input
                        type="search"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search events…"
                        aria-label="Search events"
                        className="w-full bg-white/5 border border-white/10 rounded-full pl-10 pr-9 py-2.5 text-sm text-white placeholder:text-gray-400 focus:outline-none focus:border-blue-500/60 focus:ring-1 focus:ring-blue-500/50 transition-all"
                    />
                    {query && (
                        <button
                            onClick={() => setQuery("")}
                            aria-label="Clear search"
                            className="absolute right-1 top-1/2 -translate-y-1/2 p-2 rounded-full text-gray-500 hover:text-white hover:bg-white/10 transition-colors"
                        >
                            <X size={14} />
                        </button>
                    )}
                </div>
            </div>
            {(query || filter !== "all" || typeFilter !== "all") && (
                <p className="text-center text-sm text-gray-500 mb-6" role="status">
                    {filteredEvents.length} {filteredEvents.length === 1 ? "event" : "events"} found
                </p>
            )}

            {/* Events Grid */}
            <div key={`${filter}-${sort}-${typeFilter}`} className="event-grid grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 max-w-7xl mx-auto">
                {filteredEvents.map((event) => (
                    <button
                        type="button"
                        key={event.id}
                        aria-haspopup="dialog"
                        onClick={() => { setRegistrationError(""); setSelectedEvent(event); }}
                        aria-label={`View details of ${event.title} · ${EVENT_LABELS[eventTypeOf(event.eventType)]}`}
                        className="event-card group text-left bg-white/5 border border-white/10 rounded-2xl overflow-hidden hover:border-blue-500/50 transition-colors hover:bg-white/10 cursor-pointer flex flex-col h-full focus-visible:ring-2 focus-visible:ring-blue-400"
                    >
                        {/* Image */}
                        <div className="event-art relative h-48 w-full overflow-hidden">
                            <Image
                                src={event.image || "/images/banner.png"}
                                alt={event.title}
                                fill
                                sizes="(max-width: 767px) calc(100vw - 32px), (max-width: 1023px) calc((100vw - 64px) / 2), (max-width: 1312px) calc((100vw - 96px) / 3), 406px"
                                className="object-cover transition-transform duration-500 group-hover:scale-110"
                            />
                            <div className="absolute inset-0 bg-gradient-to-t from-black via-black/45 to-transparent" />
                            <span className="type-chip absolute top-3 left-3">{EVENT_LABELS[eventTypeOf(event.eventType)]}</span>
                            <div className="absolute bottom-4 left-4 right-4">
                                <h3 className="text-xl font-bold text-white mb-2 line-clamp-2">{event.title}</h3>
                                <div className="flex items-center gap-4 text-sm text-gray-300">
                                    <span className="flex items-center gap-1.5">
                                        <Calendar size={14} className="text-blue-400" />
                                        {event.date}
                                    </span>
                                    <span className={`px-2 py-0.5 rounded-full text-xs font-bold border ${
                                        event.status === 'ongoing' ? 'bg-red-500/20 text-red-400 border-red-500/30' :
                                        event.status === 'upcoming' ? 'bg-green-500/20 text-green-400 border-green-500/30' :
                                        'bg-gray-500/20 text-gray-400 border-gray-500/30'
                                    }`}>
                                        {event.status === 'ongoing' ? 'Live' : event.status === 'upcoming' ? 'Upcoming' : 'Past'}
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* Content */}
                        <div className="p-5 flex flex-col flex-grow w-full">
                            <p className="text-gray-400 text-sm line-clamp-3 mb-6 flex-grow">
                                {event.description}
                            </p>
                            <span className="text-blue-400 text-sm font-medium flex items-center gap-2 group-hover:translate-x-2 transition-transform">
                                Registration {event.registrationStatus} · Details <ExternalLink size={16} />
                            </span>
                        </div>
                    </button>
                ))}
            </div>

            {filteredEvents.length === 0 && (
                <div className="text-center py-20 bg-white/5 border border-white/10 rounded-2xl max-w-md mx-auto">
                    <Search size={40} className="mx-auto text-gray-600 mb-4" />
                    <p className="text-lg text-gray-400">{query ? `No events match “${query}”.` : "No events found for this category."}</p>
                    {query && (
                        <button onClick={() => setQuery("")} className="mt-4 text-sm text-blue-400 hover:text-blue-300 font-medium">
                            Clear search
                        </button>
                    )}
                </div>
            )}

            {/* Modal */}
            {selectedEvent && (
                <Modal labelledBy="event-modal-title" onDismiss={() => setSelectedEvent(null)}>
                    <div className="bg-[#0a0a0a] border border-white/10 rounded-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto relative shadow-2xl animate-in zoom-in-95 duration-200">
                        {/* Close Button */}
                        <button
                            onClick={() => setSelectedEvent(null)}
                            aria-label="Close event details"
                            className="absolute top-3 right-3 p-3 bg-black/80 rounded-full hover:bg-black text-white hover:text-white transition-colors z-10 focus-visible:ring-2 focus-visible:ring-blue-400"
                        >
                            <X size={20} />
                        </button>

                        {/* Modal Image */}
                        <div className="relative flex min-h-56 w-full items-end pt-16 sm:min-h-64">
                            <Image
                                src={selectedEvent.image || "/images/banner.png"}
                                alt={selectedEvent.title}
                                fill
                                sizes="min(calc(100vw - 32px), 768px)"
                                className="object-cover"
                            />
                            <div className="absolute inset-0 bg-gradient-to-t from-[#0a0a0a] via-black/75 to-black/25" />

                            <div className="relative w-full p-5 sm:p-8">
                                <span className="type-chip mb-2">{EVENT_LABELS[eventTypeOf(selectedEvent.eventType)]}</span>
                                <h2 id="event-modal-title" className="text-2xl sm:text-3xl font-bold text-white mb-2">{selectedEvent.title}</h2>
                                <div className="flex flex-wrap gap-2 text-gray-200">
                                    <span className="flex items-center gap-2 bg-white/10 px-3 py-1 rounded-full text-sm">
                                        <Calendar size={16} className="text-blue-400" />
                                        {selectedEvent.date || 'Date TBD'}
                                    </span>
                                    <span className="flex items-center gap-2 bg-white/10 px-3 py-1 rounded-full text-sm">
                                        <Clock size={16} className="text-purple-400" />
                                        {selectedEvent.time || 'Time TBD'}
                                    </span>
                                    <span className="flex items-center gap-2 bg-white/10 px-3 py-1 rounded-full text-sm">
                                        <MapPin size={16} className="text-red-400" />
                                        {selectedEvent.venue || 'Venue TBD'}
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* Modal Content */}
                        <div className="p-5 sm:p-8">
                            {/* Rating display for past events */}
                            {selectedEvent.status === 'past' && selectedEvent.avgRating != null && selectedEvent.avgRating > 0 && (
                                <div className="flex items-center gap-3 mb-6 bg-yellow-500/10 border border-yellow-500/20 px-4 py-3 rounded-xl">
                                    <div className="flex items-center gap-1">
                                        {[1, 2, 3, 4, 5].map((star) => (
                                            <Star
                                                key={star}
                                                size={18}
                                                className={star <= Math.round(selectedEvent.avgRating!) ? 'text-yellow-400' : 'text-gray-600'}
                                                fill={star <= Math.round(selectedEvent.avgRating!) ? 'currentColor' : 'none'}
                                            />
                                        ))}
                                    </div>
                                    <span className="text-yellow-400 font-bold text-sm">{selectedEvent.avgRating.toFixed(1)}</span>
                                    <span className="text-gray-500 text-sm">({selectedEvent.feedbackCount || 0} {selectedEvent.feedbackCount === 1 ? 'review' : 'reviews'})</span>
                                </div>
                            )}

                            <div className="max-w-none mb-8">
                                <h3 className="text-xl font-bold text-white mb-4">About the Event</h3>
                                {/* Shared sanitized markdown renderer (handles plain text too). */}
                                <Markdown>{selectedEvent.fullDescription || selectedEvent.description}</Markdown>

                                {selectedEvent.details && selectedEvent.details.length > 0 && (
                                    <>
                                        <h3 className="text-xl font-bold text-white mt-8 mb-4">What to Expect</h3>
                                        <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                            {selectedEvent.details.map((detail, idx) => (
                                                <li key={idx} className="flex items-start gap-3 text-gray-300">
                                                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
                                                    {detail}
                                                </li>
                                            ))}
                                        </ul>
                                    </>
                                )}
                            </div>

                            <EventActions event={selectedEvent}/>
                            {registration?.participantUpdate && <p className="mb-5 rounded-lg bg-blue-900/30 p-4 whitespace-pre-wrap break-words">Organizer update: {registration.participantUpdate}</p>}
                            {/* Action Buttons */}
                            <div className="flex flex-col sm:flex-row sm:flex-wrap gap-4 pt-8 border-t border-white/10">
                                {renderActionButton()}
                            </div>
                        </div>
                    </div>
                </Modal>
            )}

            {showCheckIn && selectedEvent && user && (
                <CheckInModal
                    eventId={selectedEvent.id}
                    onClose={() => setShowCheckIn(false)}
                    onSuccess={() => checkStatus()}
                />
            )}

            {showFeedback && selectedEvent && user && (
                <FeedbackModal
                    eventId={selectedEvent.id}
                    onClose={() => setShowFeedback(false)}
                    onSuccess={() => checkStatus()}
                />
            )}
            {showTeamModal && selectedEvent && currentUserProfile && (
                <TeamRegistrationModal
                    event={selectedEvent}
                    userProfile={currentUserProfile}
                    existingRegistration={registration}
                    onClose={() => setShowTeamModal(false)}
                    onRegister={handleTeamRegistration}
                    onStatusChange={() => checkStatus()}
                />
            )}

            {/* Unregister confirmation dialog */}
            {confirmUnregister && (
                <Modal labelledBy="unregister-dialog-title" onDismiss={() => { if (!unregistering) setConfirmUnregister(false); }}>
                    <div className="bg-[#0a0a0a] border border-white/10 rounded-2xl w-full max-w-md shadow-2xl animate-in zoom-in-95 duration-200 p-5 sm:p-8">
                        <h3 id="unregister-dialog-title" className="text-xl font-bold text-white mb-3">Unregister from Event?</h3>
                        <p className="text-gray-400 text-sm mb-6">
                            You will be removed from this event. If there is a waitlist, the next person will be promoted.
                        </p>
                        {registrationError && <p role="alert" className="mb-4 text-sm text-red-300">{registrationError}</p>}
                        <div className="flex flex-wrap gap-3 justify-end">
                            <button
                                onClick={() => setConfirmUnregister(false)}
                                className="px-6 py-2 bg-white/10 hover:bg-white/20 text-gray-300 rounded-lg transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleUnregister}
                                disabled={unregistering || selectedEvent?.registrationStatus !== "open"}
                                className="px-6 py-2 bg-red-600 hover:bg-red-500 text-white rounded-lg transition-colors disabled:opacity-50 flex items-center gap-2"
                            >
                                {unregistering ? <Loader2 size={18} className="animate-spin" /> : "Yes, Unregister"}
                            </button>
                        </div>
                    </div>
                </Modal>
            )}
        </div>
    );
}
