"use client";
import { useState, useEffect } from 'react';
import { collection, query, getDocs, orderBy, limit } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import Link, {useAccess} from './Workspace';

type Item = {id:string;title:string;where:string;when:string};
function Feed({activity=false}:{activity?:boolean}) {
    const [rows,setRows] = useState<Item[]>([]);
    const [message,setMessage] = useState('Loading…');
    useEffect(()=>{
        let active=true;
        const field=activity?'timestamp':'registeredAt';
        getDocs(query(collection(db,activity?'audit_logs':'registrations'),orderBy(field,'desc'),limit(5))).then(snap=>{
            if(!active)return;
            setRows(snap.docs.map(doc=>({id:doc.id,
                title:activity?`${doc.get('source')==='client'?'Client note: ':''}${doc.get('action')}`:doc.get('teamName')||doc.get('leaderName')||doc.get('userName')||'Individual entry',
                where:activity?'~/logs':`~/events/${doc.get('eventId')}/registrations`,when:doc.get(field)?.toDate?.().toLocaleString() || ''})));
            setMessage(snap.empty?'No records yet.':'');
        }).catch(()=>{if(active)setMessage('Records unavailable. Check access or reload.');});
        return ()=>{active=false;};
    },[activity]);
    return <section className="min-w-0 rounded-2xl border border-white/10 bg-white/[.025] p-5 text-white"><h2 className="mb-3 text-lg font-semibold">{activity?'Recent activity':'Latest registrations'}</h2>
        <p role="status" className="text-slate-400">{message}</p><ul className="divide-y divide-white/10">{rows.map(item=><li key={item.id}><Link className="block break-words py-3 hover:text-blue-300" href={item.where}>{item.title}<span className="block text-xs text-slate-400">{item.when}</span></Link></li>)}</ul></section>;
}
export default function RecentWork(){
    const {permissions,isCTO}=useAccess();
    return <div className="grid gap-5 lg:grid-cols-2">{(isCTO||permissions.includes('events.manage'))&&<Feed/>}{(isCTO||permissions.includes('audit.view'))&&<Feed activity/>}</div>;
}
