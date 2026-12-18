"use client";
import { useState, useEffect } from 'react';
import { collection, query, getDocs, orderBy, limit, startAfter, type QueryDocumentSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import Link from '@/components/admin/Workspace';

export default function InvitationsPage() {
    const [pages,setPages] = useState<QueryDocumentSnapshot[]>([]);
    const [rows,setRows] = useState<QueryDocumentSnapshot[]>([]);
    const [status,setStatus] = useState('Loading invitations…');
    const [filter,setFilter] = useState('');
    useEffect(()=>{
        let current = true;
        const last = pages.at(-1);
        setRows([]);setStatus('Loading invitations…');
        getDocs(query(collection(db,'invitations'),orderBy('createdAt','desc'),...(last?[startAfter(last)]:[]),limit(26))).then(result=>{
            if(current){setRows(result.docs);setStatus(result.empty?'No invitations yet.':'');}
        }).catch(()=>{if(current)setStatus('Could not load invitations. Check your connection and permissions.');});
        return ()=>{current=false;};
    },[pages]);
    const matches = rows.slice(0,25).filter(r=>['eventTitle','teamName','senderName','targetName','status'].some(k=>String(r.get(k) || '').toLowerCase().includes(filter.trim().toLowerCase())));
    return <section className="space-y-5 text-white">
        <h1 className="text-3xl font-bold">Team invitations</h1>
        <label className="block">Filter this page<input className="mt-2 block w-full max-w-xl rounded-lg border border-white/20 bg-white/5 p-3" type="search" value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Team, student, event or status"/></label>
        <p role="status">{status || `${matches.length} results on page ${pages.length+1}`}</p>
        <ul className="divide-y divide-white/10">{matches.map(row=><li key={row.id} className="flex flex-wrap items-center justify-between gap-3 break-words py-4">
            <div className="min-w-0"><Link href={`~/events/${row.get('eventId')}/registrations`} className="text-blue-300 underline">{row.get('eventTitle') || 'View event'}</Link>
            <p>{row.get('teamName')} · {row.get('senderName')} → {row.get('targetName')}</p></div><span className="capitalize text-slate-300">{row.get('type')} · {row.get('status')}</span>
        </li>)}</ul><div className="flex gap-3"><button className="btn btn-md btn-secondary" disabled={!pages.length} onClick={()=>setPages(pages.slice(0,-1))}>Previous</button><button className="btn btn-md btn-secondary" disabled={rows.length<=25} onClick={()=>setPages([...pages,rows[24]])}>Next</button></div>
    </section>;
}
