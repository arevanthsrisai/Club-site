"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Calendar } from "lucide-react";
import { collection, getDocs, query, where } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { auth, db } from "@/lib/firebase";
import type { Event } from "@/types";

export function JoinLink() {
    // This CTA needs session presence, not another profile and tenure lookup.
    const [signedIn, setSignedIn] = useState<boolean | null>(null);
    useEffect(() => onAuthStateChanged(auth, (user) => setSignedIn(Boolean(user))), []);
    if (signedIn === null) return <span aria-hidden="true" className="min-h-11 min-w-28" />;
    if (signedIn) return null;
    return <Link href="/auth/signup" className="btn btn-md text-cyan-200 hover:bg-cyan-400/10">Join the Family</Link>;
}

type EventPreview = Pick<Event, "id" | "status" | "date" | "title" | "venue">;

async function loadNextEvent() {
    // Do not download the entire archive for a single homepage preview.
    const live = query(collection(db, "events"), where("status", "in", ["ongoing", "upcoming"]));
    const result = await getDocs(live);
    let next: EventPreview | null = null;
    let earliest = Infinity;
    for (const item of result.docs) {
        const { status, date, title, venue } = item.data();
        const parsed = Date.parse(date);
        const time = Number.isFinite(parsed) ? parsed : Infinity;
        if (!next || (status === "ongoing" && next.status !== status) || (next.status === status && time < earliest)) {
            next = { id: item.id, status, date, title, venue };
            earliest = time;
        }
    }
    return next;
}

export function NextEvent() {
    const [event, setEvent] = useState<EventPreview | null>();
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        let active = true;
        loadNextEvent().then((next) => {
            if (active) setEvent(next);
        }).catch(() => {
            if (active) setFailed(true);
        });
        return () => { active = false; };
    }, []);

    const pending = event === undefined && !failed;
    return (
        <Link
            href={event ? `/events/${event.id}` : "/events"}
            className="surface flex min-h-36 flex-col justify-center gap-2 p-5 transition-colors hover:border-violet-400/50 hover:bg-violet-400/10 sm:p-6"
        >
            <div className="flex items-center gap-3 text-violet-300">
                <Calendar size={18} aria-hidden="true" />
                <h2 className="text-lg font-semibold text-white">{event?.status === "ongoing" ? "Happening now" : "Next event"}</h2>
                <ArrowRight size={18} className="ml-auto" aria-hidden="true" />
            </div>
            <div aria-live="polite" aria-busy={pending} className="text-sm leading-relaxed text-slate-300">
                {event ? (
                    <>
                        <p className="line-clamp-2 font-semibold text-violet-200">{event.title}</p>
                        <p>{event.date || "Date TBD"}{event.venue && ` · ${event.venue}`}</p>
                    </>
                ) : pending ? "Checking the schedule…" : failed ? "Schedule unavailable. Visit the events page." : "No upcoming events right now. Browse past workshops and talks."}
            </div>
        </Link>
    );
}
