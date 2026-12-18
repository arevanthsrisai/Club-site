"use client";
import {useState} from 'react';
import type {Event} from '@/types';
import {storedDateToInput,storedTimeToInput} from '@/lib/dateUtils';

const local = (n:number) => new Date(n).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'});
const utc = (n:number) => new Date(n).toISOString().replace(/[-:]/g,'').slice(0,15)+'Z';

export default function EventActions({event}:{event:Event}) {
    const [notice,setNotice] = useState('');
    const date = storedDateToInput(event.date);
    const {start,end} = storedTimeToInput(event.time || '');
    const from = event.startsAt || Date.parse(`${date}T${start || '00:00'}:00+05:30`);
    const until = event.endsAt || Date.parse(`${date}T${end || '23:59'}:00+05:30`);
    const calendar = from && until ? new URLSearchParams({action:'TEMPLATE',text:event.title,location:event.venue || '',details:event.description,dates:`${utc(from)}/${utc(until)}`}) : null;
    const share = async () => {
        const url = new URL(`/events/${encodeURIComponent(event.id)}`,window.location.origin).href;
        try {
            if (navigator.share) await navigator.share({title:event.title,url});
            else { await navigator.clipboard.writeText(url); setNotice('Link copied.'); }
        } catch (err) { if (!(err instanceof Error && err.name === 'AbortError')) setNotice(url); }
    };
    return <section className="my-5 rounded-xl border border-white/10 p-4 text-sm space-y-2 text-gray-300">
        <p className="font-semibold text-white">Registration: {event.registrationStatus} · {(event.maxTeamSize || 1) > 1 ? `Teams of ${event.minTeamSize || 1}–${event.maxTeamSize}` : 'Individual'}</p>
        {event.registrationOpensAt && <p>Opens {local(event.registrationOpensAt)} IST</p>}
        {(event.registrationClosesAt || event.endsAt) && <p>Closes {local(Math.min(event.registrationClosesAt || Infinity,event.endsAt || Infinity))} IST</p>}
        <p>{event.eligibleClasses?.join(', ') || 'All classes'} · {event.requireVerified ? 'Verified profiles only' : 'Complete profile required'}{event.requireApproval && ' · Subject to approval'}</p>
        {event.maxParticipants && <p>{event.maxParticipants} places {event.enableWaitlist && '· Waitlist available'}</p>}
        {event.rules && <p className="whitespace-pre-wrap break-words">Rules: {event.rules}</p>}
        <div className="flex gap-4 flex-wrap text-blue-300">
            {calendar && <a className="py-3" target="_blank" rel="noopener noreferrer" href={`https://calendar.google.com/calendar/render?${calendar}`}>Add to Google Calendar</a>}
            <button className="py-3" onClick={share}>Share event</button>
        </div>
        <p role="status" className="break-all">{notice}</p>
    </section>;
}
