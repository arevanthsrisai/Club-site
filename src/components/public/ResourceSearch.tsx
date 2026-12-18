"use client";
import { useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';

export default function ResourceSearch({index, children}: {index:string[]; children:ReactNode[]}) {
    const [query,setQuery] = useState('');
    const term = query.trim().toLowerCase();
    const results = children.filter((_,i) => index[i].toLowerCase().includes(term));
    return <>
        <div className="mx-auto max-w-lg mb-8">
            <label className="relative block">
                <Search size={17} aria-hidden="true" className="absolute top-3.5 left-4 text-slate-400" />
                <input type="search" className="input input-icon min-h-11" aria-label="Search this category" placeholder="Search titles and descriptions" value={query} onChange={e=>setQuery(e.currentTarget.value)} />
            </label>
            <p className="mt-2 text-sm text-center text-slate-300" role="status">{results.length ? `${results.length} ${results.length===1?'resource':'resources'}` : 'Nothing matches your search.'}</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">{results}</div>
    </>;
}
