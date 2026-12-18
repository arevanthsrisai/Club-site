import { db } from "@/lib/firebase";
import { collection, doc, getDoc, getDocs, query, onSnapshot } from "firebase/firestore";
import { Event } from "@/types";
import { getAuthHeaders } from '@/lib/authHeaders';
import { executeWorkflowAction } from './eventWorkflows';
import { isPublished, registrationPhase } from '@/lib/registrationCapacity';
// --- Events API ---

/**
 * Converts Firestore values (Timestamps with toJSON, nested objects)
 * to plain JSON-safe values so they can cross into Client Components.
 */
function fromFirestore(data: Record<string, unknown>): Record<string, unknown> {
    // JSON.stringify calls toJSON() on objects that have it (Firestore
    // Timestamps serialize to ISO strings); JSON.parse brings it back as
    // plain objects/primitives — no toJSON methods left behind.
    return JSON.parse(JSON.stringify(data));
}

export async function getEvents(): Promise<Event[]> {
    try {
        const q = query(collection(db, "events")); // You might want to order by date here
        const querySnapshot = await getDocs(q);
        return querySnapshot.docs.map(doc => ({...fromFirestore(doc.data()),id:doc.id} as Event)).filter(e => isPublished(e));
    } catch (error) {
        console.warn("Firebase fetch failed (Events):", error);
        return [];
    }
}

export function subscribeToEvents(callback: (events: Event[]) => void, onError?: (error: unknown) => void) {
    const q = query(collection(db, "events"));
    return onSnapshot(q, (snapshot) => {
        const events = snapshot.docs.map((doc) => ({ id: doc.id, ...fromFirestore(doc.data() as Record<string, unknown>) } as Event));
        callback(events.filter(e => isPublished(e)));
    }, onError);
}

/**
 * Real registration counts, one aggregate count query per event (no documents
 * downloaded beyond metadata). Used by the events table and the Forms page.
 */
export async function getEventRegistrationCounts(eventIds: string[]): Promise<Record<string, number>> {
    const { collection, where, getCountFromServer } = await import("firebase/firestore");
    const out: Record<string, number> = {};
    await Promise.all(eventIds.map(async (id) => {
        try {
            const snap = await getCountFromServer(query(collection(db, "registrations"), where("eventId", "==", id)));
            out[id] = snap.data().count;
        } catch (e) {
            console.warn(`Registration count for ${id} unavailable:`, e);
        }
    }));
    return out;
}

export async function createEvent(event: Omit<Event, "id">) {
    // Use the new server API that creates the event with auto-generated forms
    const { getAuthHeaders } = await import("@/lib/authHeaders");
    const headers = await getAuthHeaders();
    if (!headers) throw new Error("Sign in required.");

    const res = await fetch("/api/admin/events/create", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ event }),
    });

    const payload = await res.json().catch(() => null);
    if (!res.ok) {
        throw new Error(payload?.error || "Could not create the event.");
    }

    return payload.eventId;
}

export async function manageEvent(action: 'delete'|'edit'|'lifecycle'|'list'|'notify', eventId?:string, event?:Partial<Event>, message?:string) {
    const headers = await getAuthHeaders();
    if (!headers) throw new Error('Sign in required.');
    const response = await fetch('/api/admin/events',{method:'POST',headers:{...headers,'Content-Type':'application/json'},
        body:JSON.stringify({action,eventId,event,message})});
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Event request failed.');
    return payload as {events:Event[];notified:number};
}

export async function deleteEvent(id:string) {
    await manageEvent('delete',id);
}

export function effectiveEvent(event:Event):Event {
    const now = Date.now();
    const status = event.status === 'past' || (event.endsAt && now >= event.endsAt) ? 'past' :
        event.startsAt && now >= event.startsAt ? 'ongoing' : event.status;
    return {...event,status,registrationStatus:registrationPhase(event,now)};
}

export async function getEvent(id: string): Promise<Event | null> {
    try {
        const docRef = doc(db, "events", id);
        const docSnap = await getDoc(docRef);
        if (docSnap.exists() && isPublished(docSnap.data())) {
            return { ...fromFirestore(docSnap.data()), id: docSnap.id } as Event;
        }
        return null;
    } catch (error) {
        console.warn("Error fetching event:", error);
        return null;
    }
}

export async function updateEvent(id: string, data: Partial<Event>) {
    await manageEvent(data.title !== undefined ? 'edit' : 'lifecycle',id,data);
}

export async function startAttendance(eventId:string, _legacyCode?:string) {
    await executeWorkflowAction(eventId,'attendance','restart');
    return (await getAttendanceCode(eventId)).sessionId;
}
export async function stopAttendance(eventId:string) {
    await executeWorkflowAction(eventId,'attendance','stop');
}

export async function getAttendanceCode(eventId: string): Promise<{ code: string | null; sessionId: string | null }> {
    const snap = await getDoc(doc(db, "event_secrets", eventId));
    if (!snap.exists()) return { code: null, sessionId: null };
    const data = snap.data();
    return { code: data.code || null, sessionId: data.sessionId || null };
}

export function subscribeToEvent(id: string, callback: (event: Event | null) => void, onError?: (error: import('firebase/firestore').FirestoreError) => void) {
    const docRef = doc(db, "events", id);
    return onSnapshot(docRef, (docSnap) => {
        if (docSnap.exists() && isPublished(docSnap.data())) {
            callback({ ...docSnap.data(), id: docSnap.id } as Event);
        } else {
            callback(null);
        }
    }, onError);
}

import { Feedback } from "@/types";
import { where } from "firebase/firestore";

export async function getEventFeedbacks(eventId: string): Promise<Feedback[]> {
    try {
        const q = query(collection(db, "feedbacks"), where("eventId", "==", eventId));
        const querySnapshot = await getDocs(q);
        return querySnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as Feedback));
    } catch (error) {
        console.warn("Error fetching feedbacks:", error);
        return [];
    }
}

// Attendance records: standalone check-in records written by the student check-in API.
export interface AttendanceRecord {
    id: string;
    eventId: string;
    userId: string;
    userName: string;
    rollNo: string;
    sessionId: string;
    code: string;
    teamName: string | null;
    checkedInAt: any; // Firestore Timestamp
}

export async function getEventAttendanceRecords(eventId: string): Promise<AttendanceRecord[]> {
    try {
        const q = query(collection(db, "attendance_records"), where("eventId", "==", eventId));
        const querySnapshot = await getDocs(q);
        return querySnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as AttendanceRecord));
    } catch (error) {
        console.warn("Error fetching attendance records:", error);
        return [];
    }
}

// Attendance sessions: tracked in attendance_sessions/{sessionId}
export interface AttendanceSession {
    id: string;
    eventId: string;
    code: string;
    startedAt: any;
    endedAt: any | null;
}

export async function getEventAttendanceSessions(eventId: string): Promise<AttendanceSession[]> {
    try {
        const q = query(collection(db, "attendance_sessions"), where("eventId", "==", eventId));
        const querySnapshot = await getDocs(q);
        return querySnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as AttendanceSession));
    } catch (error) {
        console.warn("Error fetching attendance sessions:", error);
        return [];
    }
}
