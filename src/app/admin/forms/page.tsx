"use client";

import { useActionDialog } from "@/components/ui/ActionDialog";

import { useEffect, useState } from "react";
import Link, {useWorkspace,useAccess} from "@/components/admin/Workspace";
import {useRouter} from "next/navigation";
import {deleteForm, formAccess, saveForm, subscribeToForms} from "@/services/forms";
import {useToast} from "@/components/ui/Toast";
import type {Form} from "@/types/forms";
import {computeAvailability, FORM_STATUS_LABEL} from "@/lib/forms";

const button = "inline-flex items-center rounded-xl border border-white/15 px-3 py-2 text-sm font-medium hover:bg-white/10 disabled:opacity-50";

export default function FormsAdmin() {
    const ask = useActionDialog();
    const [forms,setForms]=useState<Form[]|null>(null);
    const [error,setError]=useState(false);
    const [search,setSearch]=useState("");
    const [status,setStatus]=useState("");
    const [busy,setBusy]=useState(false);
    const [limit,setLimit]=useState(30);
    const toast=useToast();
    const router=useRouter();
    const base=useWorkspace();
    const {isCTO,permissions}=useAccess();
    const manage=isCTO || permissions.includes('forms.manage') || permissions.includes('events.manage');
    useEffect(()=>subscribeToForms(setForms,()=>setError(true)),[]);
    const matches=forms?.filter(f=>(!status || status===f.status) && `${f.title} ${f.description} ${f.eventId ?? "standalone"} ${f.kind}`.toLowerCase().includes(search.trim().toLowerCase())) ?? [];
    async function act(form:Form,action:"delete"|"duplicate"|"toggle") {
        if (busy) return;
        setBusy(true);
        try {
            if (action==="delete") {
                if (await ask({ title: "Delete form", description: `Delete “${form.title}” and ${form.submissionCount} responses permanently?`, action: "Delete form", destructive: true,
                    field: form.submissionCount ? { label: "Type the exact form title to confirm deletion", validate: value => value === form.title } : undefined,
                }) === null) return;
                await deleteForm(form.id);
                toast.success("Form deleted.");
            } else {
                const details=await formAccess(form,true);
                if (action==="duplicate") {
                    const saved=await saveForm({...details,title:`Copy of ${form.title}`.slice(0,120),status:"draft"});
                    router.push(`${base}/forms/${saved.id}/edit`);
                } else {
                    const next=form.status==="published"?"draft":"published";
                    await saveForm({...details,status:next},form.id);
                    toast.success(next==="draft"?"Form unpublished.":"Form published.");
                }
            }
        } catch(err) {toast.error(err instanceof Error ? err.message : "Action failed.");}
        finally {setBusy(false);}
    }
    return <main className="mx-auto max-w-6xl space-y-5 text-white">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <div><h1 className="text-3xl font-bold">Forms</h1><p className="text-sm text-gray-400">Standalone surveys, event forms and attendance.</p></div>
            <nav className="flex flex-wrap gap-2"><Link className={button} href="~/events">Event workflows</Link><Link className={button} href="~/forms/registrations">Responses</Link><Link className={`${button} bg-blue-600`} href="~/forms/new">New form</Link></nav>
        </header>
        <div className="flex flex-wrap gap-3"><input className={`${button} min-w-0 flex-1 bg-white/5`} aria-label="Search forms" type="search" placeholder="Search title, description or event ID" value={search} onChange={e=>setSearch(e.target.value)}/>
            <select className={`${button} bg-gray-900`} aria-label="Form status" value={status} onChange={e=>setStatus(e.target.value)}><option value="">All statuses</option>{Object.entries(FORM_STATUS_LABEL).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></div>
        {error ? <p role="alert">Could not load forms. Check your permissions and reload.</p> : !forms ? <p role="status">Loading forms…</p> : !matches.length ? <p>No matching forms.</p> : matches.slice(0,limit).map(f=><article key={f.id} className="rounded-2xl border border-white/10 bg-white/5 p-5 space-y-3">
            <div className="flex flex-wrap justify-between gap-2"><h2 className="text-lg font-bold break-words">{f.title}</h2><span className="text-sm text-blue-300">{FORM_STATUS_LABEL[f.status]} · v{f.version}</span></div>
            <p className="text-sm text-gray-400 break-all">{f.kind==="attendance"?"Attendance · ":""}{f.eventId?`Event ${f.eventId}`:"Standalone"}{f.restricted?" · Restricted":""} · {f.submissionCount}{f.submissionLimit?` / ${f.submissionLimit}`:""} responses {f.status==="published"?` · ${computeAvailability(f).replaceAll("-"," ")}`:""}</p>
            <div className="flex flex-wrap gap-2"><Link className={button} href={`~/forms/${f.id}/edit`}>Edit</Link><Link className={button} href={`~/forms/registrations?form=${f.id}`}>Responses</Link>
                {f.status==="published" && <Link className={button} href={`/forms/${f.id}`}>Open public page</Link>}
                <button disabled={busy || !(manage || permissions.includes('forms.edit'))} className={button} onClick={()=>act(f,"toggle")}>{f.status==="published"?"Unpublish":"Publish"}</button>
                <button disabled={busy || !(manage || (permissions.includes('forms.edit') && permissions.includes('forms.create')))} className={button} onClick={()=>act(f,"duplicate")}>Duplicate</button>
                <button disabled={busy || !(manage || permissions.includes('forms.delete'))} className={`${button} text-red-300`} onClick={()=>act(f,"delete")}>Delete</button></div>
        </article>)}
        {matches.length>limit && <button className={button} onClick={()=>setLimit(limit+30)}>Load more</button>}
    </main>;
}
