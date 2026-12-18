"use client";
import { useState, useEffect } from 'react';
import { collection, query, getDocs, limit, startAfter, orderBy, documentId, type QueryDocumentSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import Modal from '@/components/ui/Modal';

export default function CollectionManager({collectionName, onClose}:{collectionName:string;onClose:()=>void}) {
    const [pages,setPages] = useState<QueryDocumentSnapshot[]>([]);
    const [docs,setDocs] = useState<QueryDocumentSnapshot[]>([]);
    const [status,setStatus] = useState('Loading…');
    useEffect(()=>{
        let current = true;
        setStatus('Loading…'); setDocs([]);
        const after = pages.at(-1);
        const q = query(collection(db,collectionName),orderBy(documentId()),...(after?[startAfter(after)]:[]),limit(21));
        getDocs(q).then(s=>{if(current){setDocs(s.docs);setStatus(s.empty?'No records.':'');}}).catch(()=>{if(current)setStatus('Records unavailable. Check your access and connection.');});
        return ()=>{current=false;};
    },[collectionName,pages]);
    return <Modal onDismiss={onClose} label="Inspect records"><div className="max-h-[85dvh] w-full max-w-3xl overflow-auto rounded-2xl border border-white/20 bg-[#10131a] p-5 text-white">
        <div className="flex flex-wrap items-center justify-between"><h2 className="break-all text-xl font-semibold">{collectionName} · read-only</h2><button onClick={onClose} className="btn btn-secondary btn-md">Close</button></div>
        <p role="status">{status}</p>{docs.slice(0,20).map(d=><details key={d.id} className="border-b border-white/10 py-3"><summary className="cursor-pointer break-all">{d.id}</summary><pre className="mt-3 whitespace-pre-wrap break-all text-xs text-slate-300">{JSON.stringify(d.data(),null,2)}</pre></details>)}
        <div className="mt-4 flex items-center justify-between"><button className="btn btn-md btn-secondary" disabled={!pages.length} onClick={()=>setPages(pages.slice(0,-1))}>Back</button>Page {pages.length+1}<button className="btn btn-md btn-secondary" disabled={docs.length<=20} onClick={()=>setPages([...pages,docs[19]])}>Next</button></div>
    </div></Modal>;
}
